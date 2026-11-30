// TURN（中継）サーバー。直接つながらない回線（越えにくい NAT）どうしでも、TURN を通せばつながる。
// 中継を通るのは直接つながらない2人の間だけで、中身は暗号のまま（WebRTC の決まり）。
//
// 使い方：TURN サービス（例：Metered の無料アカウント）で「ブラウザに置いてよい鍵」で取れる URL を TURN_URL に書く。
//   例：'https://<アプリ名>.metered.live/api/v1/turn/credentials?apiKey=<ブラウザ用の鍵>'
//   この URL を開くと、ICE サーバーの並び（[{ urls, username, credential }, ...]）が返る。
// 空のままなら TURN は使わない（今までどおり STUN だけで直接つなぐ）。
// ゲームは chooseLink で、TURN が使えれば中継だけで、使えなければ TURN なしでつなぐ（0.21.0）。
// Metered の無料アカウント（月 500MB。2026-11-22 に人が作った）。ブラウザに置いてよい鍵なので公開してよい
export const TURN_URL = 'https://stm-connect782.metered.live/api/v1/turn/credentials?apiKey=873f53e606562c97a9540736965f11277562';

// TURN サーバーの並びを取る。取れなければ null（つなぐのは止めない）
export async function turnServers(url = TURN_URL, { timeout = 5000 } = {}) {
  if (!url) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) return null;
    const list = await res.json();
    // STUN は Trystero が自分で持っているので、turn: / turns: だけ渡す
    const turn = (Array.isArray(list) ? list : list.iceServers ?? [])
      .map((s) => ({ ...s, urls: [].concat(s.urls).filter((u) => /^turns?:/.test(u)) }))
      .filter((s) => s.urls.length);
    return turn.length ? turn : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// TURN の中継が今使えるか（今月の使用量が残っていて、この回線から届くか）を、中継の候補が出るかで確かめる。
// 鍵は使用量が切れても取れるので、鍵だけでは分からない。ブラウザの外（テスト）では false
export async function relayWorks(turn, { timeout = 6000 } = {}) {
  if (!turn || typeof RTCPeerConnection === 'undefined') return false;
  let pc;
  try {
    pc = new RTCPeerConnection({ iceServers: turn, iceTransportPolicy: 'relay' });
    pc.createDataChannel('check');
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), timeout);
      const done = (ok) => { clearTimeout(timer); resolve(ok); };
      pc.onicecandidate = (e) => {
        if (!e.candidate) done(false); // 集め終わっても中継の候補がない
        else if (/ typ relay /.test(e.candidate.candidate)) done(true);
      };
      pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(() => done(false));
    });
  } catch {
    return false;
  } finally {
    pc?.close();
  }
}

// つなぎ方を決める（人の判断 2026-11-30）：Metered の TURN が使えるなら、中継だけでつなぐ（TURN 優先）。
// 鍵が取れない・中継が使えない（使用量が切れたなど）なら、TURN なし（今までの直接の方法）。
// 返す物：{ via: 'turn', rtcConfig } か { via: 'direct', reason: 'key'（鍵が取れない）| 'relay'（中継が使えない） }
export async function chooseLink({ url = TURN_URL, check = relayWorks } = {}) {
  const turn = await turnServers(url);
  if (!turn) return { via: 'direct', reason: 'key' };
  if (!(await check(turn))) return { via: 'direct', reason: 'relay' };
  return { via: 'turn', rtcConfig: { iceServers: turn, iceTransportPolicy: 'relay' } };
}

// 待合室に出す、つなぎ方の説明
export function linkText(link) {
  if (!link) return '';
  if (link.via === 'turn') return 'TURN の中継（Metered）でつないでいます';
  return {
    key: 'TURN なしでつないでいます（TURN の鍵を取れませんでした）',
    relay: 'TURN なしでつないでいます（TURN の中継が使えませんでした。今月の使用量が切れたのかもしれません）',
    peer: 'TURN なしでつなぎ直しました（TURN の中継ではホストが見つかりませんでした）',
  }[link.reason] ?? 'TURN なしでつないでいます';
}
