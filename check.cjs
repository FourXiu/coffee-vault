const { Client } = require('ssh2');
const _cred = require('./nas_cred.cjs')();
const c = new Client();
const cmd = process.argv[2] || 'pwd && echo "---" && echo $HOME && echo "---" && ls -ld $HOME && echo "---" && touch $HOME/.write_test && echo "HOME_WRITABLE" && rm $HOME/.write_test && echo "---" && ls -la /volume1 2>/dev/null | head -20; ls -la /volume2 2>/dev/null | head -20; ls -la / | head -30';
c.on('ready', () => {
  c.exec(cmd, (err, stream) => {
    if (err) { console.error(err.message); c.end(); return; }
    stream.on('data', d => process.stdout.write(d.toString()));
    stream.stderr.on('data', d => process.stderr.write(d.toString()));
    stream.on('close', () => c.end());
  });
});
c.connect({ host: _cred.host, port: _cred.port, username: _cred.username, password: _cred.password, readyTimeout: 20000 });
