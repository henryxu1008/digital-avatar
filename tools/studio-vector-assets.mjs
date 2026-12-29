// Optional, explicit setup before starting Vite or building a deployment.
// node tools/studio-vector-assets.mjs [--check]  (--check is read-only and offline)
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const cache = join(root, 'local-data/studio-vectors')
const output = join(root, 'public/studio-vectors')
const model = 'https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2'
const revision = '2c4055b12046f11709e9df2c122e59ffbdc2f900'
const ort = 'https://raw.githubusercontent.com/microsoft/onnxruntime/89f8206ba4/'
const transformers = '@huggingface/transformers@3.8.1'
const modelFile = name => model + '/resolve/' + revision + '/' + name

// Only these files are published. Never copy the package tree or local configuration.
const assets = [
  ['transformers.min.js', 'aa5002b70e789798da263f5f99c62bd3e8fcd0c119258a493c40c180648365fa'],
  ['ort-wasm-simd-threaded.jsep.mjs', '08fb86ec433c78bfb032c5d84a68b8e8e5a8d81268fa39e24314179a5767a5b9'],
  ['ort-wasm-simd-threaded.jsep.wasm', 'c46655e8a94afc45338d4cb2b840475f88e5012d524509916e505079c00bfa39'],
  ['model/config.json', '05b570bff786faa5c4604152aa16f19f77ed6dfc31e47dd0f3dd987078693ac7', modelFile('config.json')],
  ['model/tokenizer.json', 'b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441', modelFile('tokenizer.json')],
  ['model/tokenizer_config.json', '3f5961b9ac86288cccdb97f32fb848d6187c78e1603958c53f3ea1f296b7d8a2', modelFile('tokenizer_config.json')],
  ['model/onnx/model_quantized.onnx', '66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc', modelFile('onnx/model_quantized.onnx')],
  ['LICENSE-Apache-2.0.txt', 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30', '@huggingface/transformers/LICENSE'],
  ['LICENSE-Jinja.txt', 'd6e7b19451c1b3d1d66353bb4b1274138953b3bfd9ae60c56e77b1f548796982', '@huggingface/jinja/LICENSE'],
  ['LICENSE-ONNX-Runtime.txt', '2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c', ort + 'LICENSE'],
  ['ONNX-Runtime-ThirdPartyNotices.txt', 'e9e90971a8e75a9a8ac0c6412e29c1202d079998389915aa485f46c816c3b4cc', ort + 'ThirdPartyNotices.txt'],
]
const sources = [
  'Studio optional local inference assets. Binaries and model files are copied unmodified.',
  'Transformers.js ' + transformers + ' (Apache-2.0), including bundled Jinja (MIT).',
  'https://www.npmjs.com/package/@huggingface/transformers/v/3.8.1',
  'ONNX Runtime Web 1.22.0-dev.20250409-89f8206ba4 (MIT), including third-party notices.',
  'https://github.com/microsoft/onnxruntime/tree/89f8206ba4',
  '',
  'Xenova quantized ONNX conversion and tokenizer files at this revision:',
  model + '/blob/' + revision + '/README.md',
  'The original Sentence Transformers model card declares Apache-2.0:',
  'https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2/blob/e8f8c211226b894fcb81acc59f3b34ba3efd5f42/README.md',
  'The conversion has no separate license declaration at this revision. Review before redistribution.',
  '',
  'SHA-256',
  ...assets.map(([name, hash]) => hash + '  ' + name),
  '',
].join('\n')

async function valid(file, expected) {
  const hash = createHash('sha256')
  try {
    for await (const chunk of createReadStream(file)) hash.update(chunk)
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
  return hash.digest('hex') === expected
}

// Keep partial downloads outside Vite's public directory, including during refreshes.
async function publish(file, expected, produce) {
  await mkdir(cache, { recursive: true })
  const temp = join(cache, randomUUID() + '.partial')
  try {
    await produce(temp)
    if (!await valid(temp, expected)) throw new Error('SHA-256 mismatch')
    await mkdir(dirname(file), { recursive: true })
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true })
  }
}

const args = process.argv.slice(2)
if (args.length > 1 || (args.length && args[0] !== '--check')) {
  console.error('Usage: node tools/studio-vector-assets.mjs [--check]')
  process.exit(1)
}
const check = args[0] === '--check'
let installed = false
let changed = 0
const manifest = [...assets, ['SOURCES.txt', createHash('sha256').update(sources).digest('hex')]]
for (const [name, hash, origin] of manifest) {
  const target = join(output, name)
  let action = 'verify'
  try {
    if (await valid(target, hash)) continue
    if (check) {
      console.error('Missing or incorrect SHA-256: ' + name)
      process.exitCode = 1
      continue
    }
    if (name === 'SOURCES.txt') {
      await publish(target, hash, temp => writeFile(temp, sources))
    } else {
      const remote = origin?.startsWith('https://')
      const file = remote ? join(cache, name) : join(cache, 'node_modules', origin ?? '@huggingface/transformers/dist/' + name)
      if (!await valid(file, hash)) {
        if (remote) {
          action = 'download and verify'
          await publish(file, hash, async temp => {
            const response = await fetch(origin, { signal: AbortSignal.timeout(300_000) })
            if (!response.ok) throw new Error('HTTP ' + response.status)
            await pipeline(response.body, createWriteStream(temp, { flags: 'wx' }))
          })
        } else if (!installed) {
          action = 'install ' + transformers + ' for'
          const command = 'npm install --prefix local-data/studio-vectors --ignore-scripts --no-fund --no-audit --save-exact ' + transformers
          const result = spawnSync(command, { cwd: root, shell: true, windowsHide: true, stdio: 'ignore' })
          if (result.status !== 0) throw new Error('npm install failed')
          installed = true
        }
      }
      action = 'copy and verify'
      await publish(target, hash, temp => copyFile(file, temp))
    }
    changed++
  } catch (error) {
    // Never print signed redirect URLs, local npm configuration or raw network errors.
    const detail = /^(HTTP \d{3}|SHA-256 mismatch|npm install failed)$/.test(error.message) ? ' (' + error.message + ')' : ''
    console.error('Failed to ' + action + ' ' + name + detail)
    process.exitCode = 1
    break
  }
}
if (!process.exitCode) console.log('public/studio-vectors/ verified ' + manifest.length + ' files, updated ' + changed)
