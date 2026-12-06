import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, readCsv } from '../web/js/xlsx-io.js';
import { parseWorkbook } from '../src/engine/excel.mjs';

test('CSV: اقتباس وفواصل وأسطر داخل الحقول وBOM', () => {
  assert.deepEqual(parseCsv('\uFEFFأ,ب\n"س, ص","""ع"""\n"سطر\nثانٍ",x\n'), [['أ', 'ب'], ['س, ص', '"ع"'], ['سطر\nثانٍ', 'x']]);
  const s = readCsv(new TextEncoder().encode('المعلن,سعر منزلي\nريم,1500\n'), 'f.csv');
  assert.equal(parseWorkbook(s).advertisers[0].prices[0].amount, 1500);
});
