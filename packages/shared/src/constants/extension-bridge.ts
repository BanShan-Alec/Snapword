/**
 * 浏览器扩展桥接宿主注册契约（B-13 §3 / ADR-0014 §2）。
 *
 * `EXTENSION_BRIDGE_EXTENSION_ID` 由 `EXTENSION_BRIDGE_MANIFEST_PUBLIC_KEY`（base64 SPKI DER）
 * 的 SHA-256 前 16 字节按 nibble 映射 a-p 得出；`manifest.json` 的 `key` 字段未来必须固定
 * 为该公钥（私钥不提交、未打包扩展无需私钥），使扩展 ID 永久稳定并与宿主 allowed_origins 一致。
 */
export const EXTENSION_BRIDGE_HOST_NAME = 'com.snapword.bridge' as const;
export const EXTENSION_BRIDGE_MANIFEST_FILE_NAME = `${EXTENSION_BRIDGE_HOST_NAME}.json` as const;
export const EXTENSION_BRIDGE_EXTENSION_ID = 'bjjplggecoodnagclgfhnbjfdmadaffg' as const;
export const EXTENSION_BRIDGE_MANIFEST_PUBLIC_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwPU9wH8JgbOaNEm6H9JnV2ocqcZYYhI6gohcGGKP9em+azobYvzjgujZOIbD0joOOkXhVY9Obq9WKNGnaKyqAox3ETo6NlYmhSfJwxli4vpdwt2qW1a5YRyj9m/Lc7RwATb+jynlEAnKEhlApBT/hse96m5tRXMRtZMOPxZcmOdeAPAk+tpnPT7lebA6aYEOdYOtIpff3fMqeEbxh598TzYQjiuOoVQGI4//fUwGQVJ/Cr7Ckz7UiRV+pW/reUt4OxbOH3fvE98z/TJrkcnaR/6tLMJfjjJ2olAX0GmdIKUvtZQmDvOI8qjVYojNXfj1fjMSxP5lobKTZxZQA4ROZwIDAQAB' as const;
