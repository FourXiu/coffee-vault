const { Client } = require('ssh2');
const fs = require('fs');
const _cred = require('./nas_cred.cjs')();
const c = new Client();
const REMOTE = '/home/a651568441/docker/coffee/start.sh';
c.on('ready', () => {
  c.sftp((err, sftp) => {
    if (err) { console.error(err); process.exit(1); }
    sftp.fastPut('d:/wendang/CoffeeWeb/start.sh', REMOTE, (e) => {
      if (e) { console.error(e); process.exit(1); }
      sftp.chmod(REMOTE, 0o755, (e2) => {
        c.exec('bash ' + REMOTE, (err2, stream) => {
          if (err2) { console.error(err2); process.exit(1); }
          stream.on('data', d => process.stdout.write(d.toString()));
          stream.stderr.on('data', d => process.stderr.write(d.toString()));
          stream.on('close', () => { c.end(); });
        });
      });
    });
  });
});
c.connect({ host: _cred.host, port: _cred.port, username: _cred.username, password: _cred.password, readyTimeout: 20000 });
