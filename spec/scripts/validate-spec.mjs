import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const specDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(specDir, '..');

const ajv = new Ajv2020({
  allErrors: true,
  strict: true,
});
addFormats(ajv);

function rel(filePath) {
  return path.relative(repoRoot, filePath);
}

function readJson(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

function formatErrors(errors = []) {
  return errors.map((err) => {
    const location = err.instancePath || '/';
    const params = err.params ? ` (${JSON.stringify(err.params)})` : '';
    return `  - ${location}: ${err.message}${params}`;
  });
}

let hasFailures = false;

console.log('=== Atoll Spec Validator (JSON Schema Draft 2020-12) ===\n');

// 1. Compile all schemas (fail immediately if any schema is invalid)
const schemaFiles = [
  { key: 'schemaV2', path: path.join(specDir, 'schema-v2.json') },
  { key: 'themeTokens', path: path.join(specDir, 'theme-tokens.schema.json') },
  { key: 'smartRules', path: path.join(specDir, 'smart-rules.schema.json') },
];

const validators = {};

for (const entry of schemaFiles) {
  try {
    const schemaObj = readJson(entry.path);
    const validate = ajv.compile(schemaObj);

    // Ensure every $defs sub-schema in schema-v2.json also compiles cleanly
    if (entry.key === 'schemaV2' && schemaObj.$defs && schemaObj.$id) {
      for (const defName of Object.keys(schemaObj.$defs)) {
        const subValidator = ajv.getSchema(`${schemaObj.$id}#/$defs/${defName}`);
        if (!subValidator) {
          throw new Error(`Unable to resolve $defs/${defName}`);
        }
      }
    }

    validators[entry.key] = validate;
    console.log(`[OK]   ${rel(entry.path)} (schema compiled)`);
  } catch (err) {
    console.error(`[FAIL] ${rel(entry.path)} (invalid schema)`);
    console.error(`  - ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

console.log('');

// 2. Validate all theme presets in spec/themes/*.json
const themesDir = path.join(specDir, 'themes');
const themeFiles = fs
  .readdirSync(themesDir)
  .filter((name) => name.endsWith('.json'))
  .sort();

if (themeFiles.length === 0) {
  console.error(`[FAIL] ${rel(themesDir)} (no theme JSON files found)`);
  hasFailures = true;
}

for (const fileName of themeFiles) {
  const filePath = path.join(themesDir, fileName);
  try {
    const data = readJson(filePath);
    const valid = validators.themeTokens(data);
    if (valid) {
      console.log(`[OK]   ${rel(filePath)}`);
    } else {
      hasFailures = true;
      console.error(`[FAIL] ${rel(filePath)}`);
      for (const line of formatErrors(validators.themeTokens.errors)) {
        console.error(line);
      }
    }
  } catch (err) {
    hasFailures = true;
    console.error(`[FAIL] ${rel(filePath)}`);
    console.error(`  - ${err instanceof Error ? err.message : String(err)}`);
  }
}

// 3. Validate spec/smart-rules.json
const smartRulesPath = path.join(specDir, 'smart-rules.json');
try {
  const smartRulesData = readJson(smartRulesPath);
  const valid = validators.smartRules(smartRulesData);
  if (valid) {
    console.log(`[OK]   ${rel(smartRulesPath)}`);
  } else {
    hasFailures = true;
    console.error(`[FAIL] ${rel(smartRulesPath)}`);
    for (const line of formatErrors(validators.smartRules.errors)) {
      console.error(line);
    }
  }
} catch (err) {
  hasFailures = true;
  console.error(`[FAIL] ${rel(smartRulesPath)}`);
  console.error(`  - ${err instanceof Error ? err.message : String(err)}`);
}

console.log('');
if (hasFailures) {
  console.error('Spec validation FAILED.');
  process.exit(1);
}

console.log('All Atoll spec schemas and data files passed validation.');
process.exit(0);
