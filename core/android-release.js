(function () {
  async function read() {
    const response = await fetch('https://s1y4x1.github.io/release.json', {
      cache: 'no-store', signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`版本信息请求失败（HTTP ${response.status}）`);
    const apk = new URL((await response.json()).apk);
    if (apk.protocol !== 'https:' || apk.username || apk.password || !/\.apk$/i.test(apk.pathname)) {
      throw new Error('未提供有效的 Android APK 下载链接');
    }
    const filename = decodeURIComponent(apk.pathname.split('/').pop());
    const version = filename.match(/^BJTUCA-v(\d{1,5}(?:\.\d{1,5}){1,3})\.apk$/i)?.[1] || '';
    return {apk, version};
  }
  globalThis.BjtuAndroidRelease = {read};
})();
