// NAS SSH 凭据读取（统一入口）
// 优先级：环境变量 > 本机凭据文件 > 内置默认值
// 密码明文只保存在本机 ~/.workbuddy/nas-credential.json：
// 不写进任何 .cjs / 记忆文件 / 命令行 / 日志，也不回显。
const fs = require('fs');
const path = require('path');
const os = require('os');

const FILE = process.env.NAS_CRED_FILE ||
  path.join(os.homedir(), '.workbuddy', 'nas-credential.json');

function readCredentialFile() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {};
  } catch (_) {
    return {};
  }
}

module.exports = function nasCred() {
  const c = readCredentialFile();
  const fromEnv = !!process.env.NAS_PASS;
  return {
    host: process.env.NAS_HOST || c.host || '192.168.1.4',
    port: parseInt(process.env.NAS_PORT || c.port || '22', 10),
    username: process.env.NAS_USER || c.user || 'a651568441',
    password: process.env.NAS_PASS || c.password || '',
    // 只暴露来源，不暴露值，便于部署日志确认凭据读取路径
    source: fromEnv ? 'env:NAS_PASS' : (c.password ? 'file:' + FILE : 'none'),
  };
};

module.exports.credentialFile = FILE;
