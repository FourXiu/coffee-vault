const { Client } = require('ssh2');
const fs = require('fs');
const cred = require('./nas_cred.cjs')();
const remote = '/home/a651568441/docker/coffee';
const c = new Client();
const exec = (cmd) => new Promise((resolve, reject) => c.exec(cmd, (e, s) => {
  if (e) return reject(e); let out = '', err = '';
  s.on('data', d => out += d); s.stderr.on('data', d => err += d);
  s.on('close', code => code === 0 ? resolve(out) : reject(new Error(err || out)));
}));
const put = (local, target) => new Promise((resolve, reject) => c.sftp((e, sftp) => {
  if (e) return reject(e); sftp.fastPut(local, target, err => err ? reject(err) : resolve());
}));
c.on('ready', async () => {
  try {
    console.log('SSH_OK');
    await exec(`cd ${remote} && cp -f server/main.py server/main.py.bak.cost && cp -f server/database.py server/database.py.bak.cost && cp -f web/dist/index.html web/dist/index.html.bak.cost`);
    await put('D:/wendang/CoffeeWeb/server/main.py', `${remote}/server/main.py`);
    await put('D:/wendang/CoffeeWeb/server/database.py', `${remote}/server/database.py`);
    console.log('BACKEND_UPLOADED');
    console.log(await exec(`cd ${remote} && bash start.sh`));
    console.log('RESTARTED');
    c.end();
    require('child_process').execFileSync(process.execPath, ['D:/wendang/CoffeeWeb/deploy_dist_pink.cjs'], { stdio: 'inherit' });
  } catch (e) { console.error(e.message); c.end(); process.exit(1); }
});
c.on('error', e => { console.error(e.message); process.exit(1); });
c.connect({ host: cred.host, port: cred.port, username: cred.username, password: cred.password, readyTimeout: 20000 });
