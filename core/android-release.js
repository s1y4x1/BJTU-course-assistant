(function () {
  async function read() {
    const repo = 's1y4x1/BJTUCA-Android';
    const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      cache: 'no-store', signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`版本信息请求失败（HTTP ${response.status}）`);
    const {tag_name: tag, assets} = await response.json();
    if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error('无效的 Android 发布版本');
    const version = tag.slice(1);
    const apk = new URL(`https://github.com/${repo}/releases/download/${tag}/BJTUCA-${tag}.apk`);
    if (!assets?.some(file => file.browser_download_url === apk.href)) throw new Error('GitHub Release 缺少对应的 APK');
    return {apk, version};
  }
  globalThis.BjtuAndroidRelease = {read};
})();
