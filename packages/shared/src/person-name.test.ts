import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alternateNames } from './person-name.js';
import type { PersonName } from './domain.js';

const n = (type: string, given: string, surname: string): PersonName => ({ type, given, surname, full: `${given} ${surname}` });

test('alternate names: surname only for the same given name, full name otherwise', () => {
  assert.deepEqual(alternateNames([n('birth', 'Karol', 'Szejna'), n('aka', 'Karol', 'Szeń'), n('aka', 'Karol', 'Schön')]), ['Szeń', 'Schön']);
  assert.deepEqual(alternateNames([n('birth', 'Julianna', 'Jankowska'), n('aka', 'Anna Julia', 'Henke')]), ['Anna Julia Henke']);
});

test('alternate names: married names, duplicates and the main name are skipped', () => {
  assert.deepEqual(alternateNames([n('birth', 'Anna', 'Komorowska'), n('married', 'Anna', 'Krygier')]), []);
  assert.deepEqual(alternateNames([n('birth', 'Jan', 'Kowal'), n('aka', 'Jan', 'Kowal'), n('aka', 'Jan', 'Bloch'), n('aka', 'Jan', 'bloch')]), ['Bloch']);
  assert.deepEqual(alternateNames([]), []);
});
