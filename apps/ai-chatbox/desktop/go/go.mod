// ai-chatbox 桌面端 Go 版后端（issue #21 Solution 5 试点：TinyGo wasip2 组件，
// 前端零改动、命令契约不变）。SDK 壳按平台仓子目录模块 + semver tag 取用，
// 不再经 replace 指本地源码。
module github.com/7zai/wasmnest-app-ai-chatbox

go 1.27.3

require github.com/7ZAI/wasmnest/wasmnest-desktop/packages/plugin-sdk-desktop/go v0.0.1

require go.bytecodealliance.org/cm v0.3.0 // indirect
