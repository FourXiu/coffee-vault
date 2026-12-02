const { Client } = require('ssh2');
const c = new Client();
const cmd = process.argv[2];
if (!cmd) { console.error('usage: node remote.cjs <command>'); process.exit(1); }
c.on('ready', () => {
  c.exec(cmd, (err, stream) => {
    if (err) { console.error(err.message); process.exit(1); }
    stream.on('data', d => process.stdout.write(d.toString()));
    stream.stderr.on('data', d => process.stderr.write(d.toString()));
    stream.on('close', code => { c.end(); process.exit(code || 0); });
  });
});
c.on('error', e => { console.error('SSH error:', e.message); process.exit(1); });
c.connect({ host: process.env.NAS_HOST, port: parseInt(process.env.NAS_PORT || '22'), username: process.env.NAS_USER, password: process.env.NAS_PASS, readyTimeout: 20000 });
