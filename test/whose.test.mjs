import { test } from 'node:test';
import assert from 'node:assert/strict';
import { destOf, readWho, secondsOf } from '../src/collect/whose.mjs';

test('ssh 명령줄에서 접속할 곳을 뽑는다', () => {
  assert.deepEqual(destOf('"C:\\Windows\\System32\\OpenSSH\\ssh.exe" -T -D 60111 -o ConnectTimeout=15 office-root sh'), { dest: 'office-root', port: '' });
  assert.deepEqual(destOf('ssh -p 2222 -i ~/.ssh/id me@example.com'), { dest: 'me@example.com', port: '2222' });
  assert.deepEqual(destOf('/usr/bin/ssh -Tp2200 -oBatchMode=yes -- office sh'), { dest: 'office', port: '2200' });
  assert.equal(destOf('sshd: root@notty'), null);
  assert.equal(destOf('node server.js'), null);
});

test('ps 의 지난 시간을 초로', () => {
  assert.equal(secondsOf('05:07'), 307);
  assert.equal(secondsOf('01:00:00'), 3600);
  assert.equal(secondsOf('2-03:04:05'), 2 * 86400 + 3 * 3600 + 245);
  assert.ok(Number.isNaN(secondsOf('?')));
});

// 서버 한 대, 계정 하나를 두 사람이 쓴다. 둘 다 같은 사무실 주소에서 들어온다.
//  - 접속 500(1000초 전): 편집기 창 700 이 붙어 있고, 그 창의 터미널에서 세션 aaaaaaaa 가 돈다.
//  - 접속 510(400초 전): 편집기 창 710 이 붙어 있고, 그 창의 터미널에서 세션 bbbbbbbb 가 돈다.
//  - 접속 520(50초 전): 터미널로 바로 들어와 세션 cccccccc 를 띄웠다.
//  - 세션 dddddddd 는 tmux 아래에서 돌아 어느 접속인지 알 수 없다.
const SERVER = `motd
@@haruchi-who 203.0.113.7
@@ps
    1     0 900000 systemd
  100     1 800000 sshd
  500   100   1000 sshd
  510   100    400 sshd
  519   100     52 sshd
  520   519     50 sshd
  521   520     49 bash
  600     1   5000 node
  700   600   1000 node
  710   600    400 node
  650   600   5000 node
  800   650    900 bash
  801   800    890 claude
  810   650    300 bash
  811   810    290 claude
  821   521     40 claude
  900     1   9000 tmux
  901   900    800 claude
@@tcp
ESTAB 0 0 10.0.0.5:22 203.0.113.7:18753 users:(("sshd",pid=500,fd=4))
ESTAB 0 0 10.0.0.5:22 203.0.113.7:40111 users:(("sshd",pid=510,fd=4))
ESTAB 0 0 10.0.0.5:22 203.0.113.7:40222 users:(("sshd",pid=520,fd=4),("sshd",pid=519,fd=4))
ESTAB 0 0 127.0.0.1:50001 127.0.0.1:39001 users:(("sshd",pid=500,fd=9))
ESTAB 0 0 127.0.0.1:39001 127.0.0.1:50001 users:(("node",pid=700,fd=20),("node",pid=600,fd=31))
ESTAB 0 0 127.0.0.1:50002 127.0.0.1:39001 users:(("sshd",pid=510,fd=9))
ESTAB 0 0 127.0.0.1:39001 127.0.0.1:50002 users:(("node",pid=710,fd=20))
LISTEN 0 511 127.0.0.1:39001 0.0.0.0:* users:(("node",pid=600,fd=18))
@@unix
u_str LISTEN 0 511 /run/user/0/vscode-git-aaaa.sock 111 * 0 users:(("node",pid=700,fd=40))
u_str LISTEN 0 511 /run/user/0/vscode-git-bbbb.sock 112 * 0 users:(("node",pid=710,fd=40))
@@claude
801\taaaaaaaa-1111\t/run/user/0/vscode-git-aaaa.sock
811\tbbbbbbbb-2222\t/run/user/0/vscode-git-bbbb.sock
821\tcccccccc-3333\t
901\tdddddddd-4444\t
@@haruchi-who-end
`;

test('이 컴퓨터의 ssh 가 시작한 때와 같은 때 들어온 접속이 내 접속이고, 거기서 열린 세션이 내 것이다', () => {
  // 이 컴퓨터의 ssh 는 1002초 전에 시작했다(서버는 2초 늦게 받았다).
  assert.deepEqual(readWho(SERVER, [1002]), { me: ['aaaaaaaa-1111'], other: ['bbbbbbbb-2222', 'cccccccc-3333'] });
  // 터미널로 바로 들어온 접속이 내 것일 때: 로그인하는 데 걸린 시간이 아니라 접속을 처음 받은 때(519)로 맞춘다.
  assert.deepEqual(readWho(SERVER, [53]), { me: ['cccccccc-3333'], other: ['aaaaaaaa-1111', 'bbbbbbbb-2222'] });
  assert.deepEqual(readWho(SERVER, [1002, 401]).me, ['aaaaaaaa-1111', 'bbbbbbbb-2222']);
});

test('이 컴퓨터의 접속을 하나도 찾지 못하면 같은 주소의 접속을 남의 것이라고 하지 않는다', () => {
  assert.deepEqual(readWho(SERVER, []), { me: [], other: [] });
  assert.deepEqual(readWho(SERVER, [5000]), { me: [], other: [] });
  // 다른 주소에서 들어온 접속은 남의 것이다.
  assert.deepEqual(readWho(SERVER.replace('@@haruchi-who 203.0.113.7', '@@haruchi-who 198.51.100.9'), []), { me: [], other: ['aaaaaaaa-1111', 'bbbbbbbb-2222', 'cccccccc-3333'] });
});

test('서버가 답을 끝까지 보내지 못했으면 아무것도 가르지 않는다', () => {
  assert.equal(readWho(SERVER.replace('@@haruchi-who-end', ''), [1002]), null);
  assert.equal(readWho('', [1002]), null);
});
