'use strict';
// Tests exécutés avec le Node intégré à Electron (npm test) : base SQLite et mises à jour.
// Lancé avec le Node du système, le script se relance lui-même sous Electron (ELECTRON_RUN_AS_NODE),
// ce qui fonctionne aussi sous Windows (pas de syntaxe VAR=valeur dans le script npm).
if (!process.versions.electron) {
  const {spawnSync} = require('node:child_process');
  const r = spawnSync(require('electron'), [__filename], {stdio: 'inherit', env: {...process.env, ELECTRON_RUN_AS_NODE: '1'}});
  process.exit(r.status ?? 1);
}
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {Store} = require('../db');
const {DatabaseSync} = require('node:sqlite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planning-test-'));
try {
  const s = new Store(path.join(dir, 'a.sqlite'));
  assert.equal(s.load(), null, 'une base neuve est vide');
  s.save({settings: {hoursPerDay: 7}, teams: [], chantiers: [], entries: []});
  assert.ok(!s.isEmpty() && !s.hasChantiers(), 'une base avec seulement des paramètres reste vierge');
  const state = {
    settings: {hoursPerDay: 7, workDays: [1, 2, 3, 4, 5], frHolidays: true, holidays: ['2026-12-24']},
    teams: [{id: 'tA', name: 'Équipe A', capacity: 2}],
    employees: [{id: 'm1', name: 'Paul', teamId: 'tA', hours: [0, 8, 8, 8, 8, 4.5, 0]}, {id: 'm2', name: 'Léa', teamId: '', hours: [0, 7, 7, 0, 7, 0, 0]}],
    chantiers: [{id: 'c1', name: 'Réno', client: 'X', color: '#2f6fde', startMode: 'date', startDate: '2026-11-02', afterId: '', phases: [
      {id: 'p1', name: 'Démolition', hours: 42, people: 2, teamId: 'tA', place: 'chantier', startMode: 'after', startDate: ''},
      {id: 'p2', name: 'Finitions', hours: 14, people: 1, teamId: '', place: 'atelier', startMode: 'date', startDate: '2026-12-01'}]},
    {id: 'c2', name: 'Suite', client: '', color: '#2e9d5b', startMode: 'after', startDate: '', afterId: 'c1', phases: [
      {id: 'p3', name: 'Pose', hours: 7, people: 1, teamId: 'tA', place: 'chantier', startMode: 'after', startDate: ''}]}],
    entries: [{id: 'e1', phaseId: 'p1', date: '2026-11-03', spent: 14, raf: 28, comment: 'ok', ts: Date.now()}],
  };
  s.save(state);
  assert.deepStrictEqual(s.load(), state, 'aller-retour des données');
  assert.ok(s.hasChantiers(), 'la base contient des chantiers');
  s.backupTo(path.join(dir, 'b.sqlite'));
  assert.ok(Store.validate(path.join(dir, 'b.sqlite')), 'la sauvegarde est une base valide');
  fs.writeFileSync(path.join(dir, 'bad.sqlite'), 'pas une base');
  assert.ok(!Store.validate(path.join(dir, 'bad.sqlite')), 'un fichier quelconque est refusé');
  s.close();
  const s2 = new Store(path.join(dir, 'b.sqlite'));
  assert.deepStrictEqual(s2.load(), state, 'la sauvegarde contient les données');
  s2.close();

  // Base créée par la version 1 du schéma : migrée à l'ouverture, données conservées.
  const old = new DatabaseSync(path.join(dir, 'v1.sqlite'));
  old.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE teams (id TEXT PRIMARY KEY, position INTEGER NOT NULL, name TEXT NOT NULL, capacity REAL NOT NULL);
    CREATE TABLE chantiers (id TEXT PRIMARY KEY, position INTEGER NOT NULL, name TEXT NOT NULL, client TEXT, color TEXT, start_date TEXT);
    CREATE TABLE phases (id TEXT PRIMARY KEY, chantier_id TEXT NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
      position INTEGER NOT NULL, name TEXT NOT NULL, hours REAL NOT NULL, people INTEGER NOT NULL, team_id TEXT, start_mode TEXT, start_date TEXT);
    CREATE TABLE entries (id TEXT PRIMARY KEY, phase_id TEXT NOT NULL, date TEXT NOT NULL, spent REAL NOT NULL, raf REAL NOT NULL, comment TEXT, ts INTEGER);
    INSERT INTO settings VALUES ('hoursPerDay', '7');
    INSERT INTO chantiers VALUES ('c1', 0, 'Ancien', '', '#000000', '2026-01-05');
    INSERT INTO phases VALUES ('p1', 'c1', 0, 'Tout', 14, 2, NULL, 'after', NULL);
    PRAGMA user_version = 1;`);
  old.close();
  assert.ok(Store.validate(path.join(dir, 'v1.sqlite')), 'une sauvegarde v1 reste restaurable');
  const s3 = new Store(path.join(dir, 'v1.sqlite'));
  const m = s3.load();
  assert.deepStrictEqual(m.employees, []);
  assert.deepStrictEqual(m.chantiers[0], {id: 'c1', name: 'Ancien', client: '', color: '#000000', startMode: 'from', startDate: '2026-01-05', afterId: '',
    phases: [{id: 'p1', name: 'Tout', hours: 14, people: 2, teamId: '', place: 'chantier', startMode: 'after', startDate: ''}]});
  s3.save({...m, employees: [{id: 'e1', name: 'A', teamId: '', hours: [0, 7, 7, 7, 7, 7, 0]}]});
  assert.equal(s3.load().employees.length, 1, 'la base migrée accepte les salariés');
  s3.close();
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}

// Moteur de planification (index.html) : extrait du renderer et exécuté sans DOM.
{
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
  const code = html.slice(html.indexOf('const uid = '), html.indexOf('/* ---------- Rendu ---------- */'));
  const E = new Function('window', 'document', `${code}; return {compute, normalize, dependents, set: s => { state = normalize(s); }};`)({planningApi: {}}, {});
  const base = (extra = {}) => ({settings: {hoursPerDay: 7, workDays: [1, 2, 3, 4, 5], frHolidays: false, holidays: []},
    teams: [{id: 't', name: 'T', capacity: 2}], employees: [], entries: [], ...extra});
  const ph = (id, hours, people, o = {}) => ({id, name: id, hours, people, teamId: 't', startMode: 'after', startDate: '', ...o});
  // 2030-01-07 est un lundi (dates futures : la prévision ne dépend pas d'aujourd'hui).
  E.set(base({chantiers: [{id: 'a', name: 'A', startDate: '2030-01-07', phases: [ph('p', 28, 2)]}]}));
  let R = E.compute();
  assert.equal(R.phases.p.baseEnd, '2030-01-08', 'sans salarié : 28 h à 2 × 7 h = 2 jours');
  assert.equal(R.chantiers.a.hAtelier, 0);

  // Horaires des salariés : 8 h lun–jeu, 4 h le vendredi ; le second ne travaille pas le mercredi.
  const emps = [{id: 'e1', name: 'X', teamId: 't', hours: [0, 8, 8, 8, 8, 4, 0]}, {id: 'e2', name: 'Y', teamId: 't', hours: [0, 8, 8, 0, 8, 4, 0]}];
  E.set(base({employees: emps, chantiers: [{id: 'a', name: 'A', startDate: '2030-01-07', phases: [ph('p', 50, 2, {place: 'atelier'})]}]}));
  R = E.compute();
  // lun 16 + mar 16 + mer 8 (un seul présent) = 40 ; jeu 16 → 56 ≥ 50
  assert.equal(R.phases.p.baseEnd, '2030-01-10', 'durée selon les horaires des salariés présents');
  assert.equal(R.phases.p.baseDays, 4);
  assert.equal(R.load.t['2030-01-09'].n, 1, 'mercredi : une seule personne planifiée');
  assert.equal(R.load.t['2030-01-07'].at, 2, 'charge atelier comptée');
  assert.equal(R.atelier['2030-01-08'], 2);
  assert.equal(R.chantiers.a.hAtelier, 50);

  // Enchaînement, « pas avant le », date bloquée, boucle ignorée.
  E.set(base({chantiers: [
    {id: 'a', name: 'A', startMode: 'from', startDate: '2030-01-07', phases: [ph('pa', 70, 2)]}, // lun 7 → ven 11
    {id: 'b', name: 'B', startMode: 'after', afterId: 'a', startDate: '', phases: [ph('pb', 14, 2)]},
    {id: 'c', name: 'C', startMode: 'after', afterId: 'b', startDate: '2030-01-21', phases: [ph('pc', 14, 2)]},
    {id: 'd', name: 'D', startMode: 'date', startDate: '2030-01-09', afterId: 'a', phases: [ph('pd', 14, 2)]},
    {id: 'x', name: 'X', startMode: 'after', afterId: 'y', startDate: '2030-02-04', phases: [ph('px', 14, 2)]},
    {id: 'y', name: 'Y', startMode: 'after', afterId: 'x', startDate: '', phases: [ph('py', 14, 2)]}]}));
  R = E.compute();
  assert.equal(R.chantiers.b.baseStart, '2030-01-14', 'B démarre le jour ouvré suivant la fin de A');
  assert.equal(R.chantiers.c.baseStart, '2030-01-21', 'C pas avant sa date');
  assert.equal(R.chantiers.d.baseStart, '2030-01-09', 'date bloquée : ne dépend pas des autres chantiers');
  assert.ok(R.chantiers.x.end && R.chantiers.y.end, 'une boucle d\'enchaînement ne bloque pas le calcul');
  assert.deepStrictEqual([...E.dependents('a')].sort(), ['b', 'c']);
}

// Le module updater requiert electron : on n'en extrait que les fonctions pures.
const src = fs.readFileSync(path.join(__dirname, '..', 'updater.js'), 'utf8').replace(/\r\n/g, '\n');
const pick = re => src.match(re)[0];
const {compareVersions, assetFor} = new Function(`${pick(/function compareVersions[\s\S]*?\n}\n/)}
  ${pick(/const ARCH_NAMES = .*\n/)}
  ${pick(/function assetFor[\s\S]*?\n}\n/)}
  return {compareVersions, assetFor};`)();
assert.ok(compareVersions('1.0.10', '1.0.9') > 0);
assert.ok(compareVersions('v1.2.0', '1.1.9') > 0);
assert.equal(compareVersions('1.0.0', '1.0'), 0);
assert.ok(compareVersions('1.0.0', '1.0.1') < 0);


// Choix du fichier de la release selon la plateforme et l'architecture
const rel = {assets: ['planning-chantiers-1.1.0-arm64.dmg', 'planning-chantiers-1.1.0-arm64.zip', 'planning-chantiers-1.1.0-x64.exe',
  'planning-chantiers-1.1.0-x64.exe.blockmap', 'planning-chantiers-1.1.0-x86_64.AppImage'].map(name => ({name}))};
assert.equal(assetFor(rel, 'zip', 'arm64')?.name, 'planning-chantiers-1.1.0-arm64.zip');
assert.equal(assetFor(rel, 'zip', 'x64'), null, 'pas de zip Intel');
assert.equal(assetFor(rel, 'exe', 'x64')?.name, 'planning-chantiers-1.1.0-x64.exe');
assert.equal(assetFor(rel, 'AppImage', 'x64')?.name, 'planning-chantiers-1.1.0-x86_64.AppImage');
assert.equal(assetFor(rel, undefined, 'x64'), null);

console.log('Tous les tests passent.');
