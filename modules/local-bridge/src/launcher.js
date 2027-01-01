import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const local = req => ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
const assets = new Set(['index.html','manifest.webmanifest','app.js','app.css','icon.svg','sw.js']);
export function servePwa(req,res) {
  const file = req.path === '/' ? 'index.html' : req.path.slice(1);
  if (!local(req) || req.hostname !== '127.0.0.1' || req.method !== 'GET' || !assets.has(file)) return res.sendStatus(404);
  res.set('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  res.set('Cache-Control','no-cache');
  res.sendFile(file,{root:fileURLToPath(new URL('../pwa/',import.meta.url))});
}

export async function launcherRequest(req, message, id) {
  if (!local(req) || !/^[a-p]{32}$/.test(id) || req.headers.origin !== 'chrome-extension://'+id)
    throw new Error('仅允许本机扩展使用');
  if (message.action === 'openCoursePwa') return;
  if (message.action !== 'createDesktopShortcut' || process.platform !== 'win32')
    throw new Error('桌面快捷方式目前仅支持 Windows');
  const edge = message.browser === 'edge';
  const vendor = edge ? 'Microsoft/Edge' : 'Google/Chrome';
  const roots = [process.env.LOCALAPPDATA,process.env.ProgramFiles,process.env['ProgramFiles(x86)']];
  const exe = roots.filter(Boolean).map(root=>path.join(root,vendor,'Application',edge?'msedge.exe':'chrome.exe')).find(p=>existsSync(p));
  if (!exe) throw new Error('找不到浏览器安装路径');
  const data = path.join(process.env.LOCALAPPDATA,vendor,'User Data');
  const profiles = (await readdir(data)).filter(name => /^(Default|Profile \d+)$/.test(name)
    && existsSync(path.join(data,name,'Local Extension Settings',id)));
  if (profiles.length !== 1) throw new Error('无法唯一确定安装扩展的浏览器配置，请检查浏览器个人资料');
  const folder = path.join(process.env.LOCALAPPDATA,'BJTUCA');
  await mkdir(folder,{recursive:true});
  const icon = path.join(folder,'course.ico');
  const png = await readFile(new URL('../../../icons/128.png',import.meta.url));
  const header = Buffer.from([0,0,1,0,1,0,128,128,0,0,1,0,32,0,0,0,0,0,22,0,0,0]);
  header.writeUInt32LE(png.length,14);
  await writeFile(icon,Buffer.concat([header,png]));
  const command = `
    $ErrorActionPreference = 'Stop'
    $target = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'BJTU 课程助手.lnk'
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($target)
    if ((Test-Path -LiteralPath $target) -and $link.Arguments -notlike '*/app/launch.html') { exit 2 }
    $link.TargetPath = $env:BJTU_EXE
    $link.Arguments = $env:BJTU_ARGS
    $link.IconLocation = $env:BJTU_ICON
    $link.Save()`;
  try {
    await promisify(execFile)(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:10000,
        env:{...process.env,BJTU_EXE:exe,BJTU_ICON:icon,
          BJTU_ARGS:'--profile-directory="'+profiles[0]+'" chrome-extension://'+id+'/app/launch.html'}});
  } catch (error) {
    throw new Error(error.code === 2 ? '桌面已有同名快捷方式，请先重命名' : '无法创建桌面快捷方式，请检查写入权限');
  }
}
