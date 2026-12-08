import { spawnSync } from 'node:child_process'

// 调用 Android 工程自带的 Gradle wrapper，兼容 Windows 与类 Unix 系统
const task = process.argv[2] ?? 'assembleDebug'
const isWindows = process.platform === 'win32'
const result = spawnSync(isWindows ? 'gradlew.bat' : './gradlew', [task], {
  cwd: new URL('../android/', import.meta.url),
  stdio: 'inherit',
  shell: isWindows,
})

if (result.error) {
  throw result.error
}
process.exit(result.status ?? 1)
