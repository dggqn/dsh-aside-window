/**
 * 构建收尾：去掉 tsc 给「只有类型导入」的 client.ts 补上的 `export {};` 模块标记。
 *
 * 宿主的 Client ModuleLoader 把客户端脚本当经典脚本注入（`window.__ModuleLoader__.load(...)`），
 * 产物里出现任何 ESM 语法都会在注入时抛错。这里只删这一个标记，并顺手断言产物没有模块语法。
 */
import { readFileSync, writeFileSync } from 'node:fs'

const file = new URL('../lib/client.js', import.meta.url)
const source = readFileSync(file, 'utf8')
const cleaned = source.replace(/\nexport \{\};\s*$/, '\n')

if (cleaned === source) {
  throw new Error('postbuild: lib/client.js did not end with the expected `export {};` marker')
}

const moduleSyntax = /^\s*(?:export|import)\s/mu
if (moduleSyntax.test(cleaned)) {
  throw new Error('postbuild: lib/client.js still contains module syntax and cannot be injected as a classic script')
}

writeFileSync(file, cleaned)
console.log('postbuild: stripped trailing `export {};` from lib/client.js')
