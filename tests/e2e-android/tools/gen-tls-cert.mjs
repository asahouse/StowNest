#!/usr/bin/env node
/**
 * 生成层 2 联调用的自签 PKCS12 证书（仅测试脚手架）。
 * SAN 覆盖 10.0.2.2（Android 模拟器访问宿主机的固定回环地址）与 localhost。
 *
 * 用法：node tools/gen-tls-cert.mjs [--out ../.cert/stownest-tls.p12]
 * 依赖本机 keytool（JDK 自带，Maven wrapper 会用到的那个 JDK 即可）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : '../../../.qa-tmp/stownest-tls.p12');
mkdirSync(dirname(out), { recursive: true });

const candidates = [
  process.env.JAVA_HOME ? `${process.env.JAVA_HOME}/bin/keytool` : null,
  'keytool'
].filter(Boolean);
const keytool = candidates.find((c) => c === 'keytool' || existsSync(`${c}.exe`) || existsSync(c));
if (!keytool) {
  console.error('未找到 keytool：请设置 JAVA_HOME 或把 JDK bin 加入 PATH');
  process.exit(2);
}
const res = spawnSync(keytool, [
  '-genkeypair', '-alias', 'stownest-tls', '-keyalg', 'RSA', '-keysize', '2048',
  '-validity', '365', '-storetype', 'PKCS12', '-keystore', out, '-storepass', 'changeit',
  '-dname', 'CN=10.0.2.2, OU=QA, O=StowNest, L=Shanghai, C=CN',
  '-ext', 'SAN=IP:10.0.2.2,DNS:localhost,IP:127.0.0.1'
], { stdio: 'inherit' });
if (res.status !== 0) process.exit(res.status ?? 1);
console.log(`[gen-tls-cert] ${out}`);
