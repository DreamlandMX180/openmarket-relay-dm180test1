# 同步用的中转

手机和电脑同步时，中间要有一个一直在线的地方转一下。这个文件夹就是它，跑在 Cloudflare 的免费版上，不用服务器，也不用域名。

它只存加密过的内容，密钥只在你自己的设备上。没有开通码，别人知道网址也用不了。

## 三种用法

- **不同步**：什么都不用做，手机和电脑各用各的。
- **用朋友的中转**：向朋友要一个邀请码，在软件的“设置 → 同步”里选“用朋友的中转”，粘贴进去。你们各有各的内容，互相看不到。
- **自己搭一个**：照下面做，大约五分钟。

## 自己搭一个

要有 [Cloudflare](https://dash.cloudflare.com/sign-up) 和 GitHub 账号，都是免费的，不用填银行卡。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/DreamlandMX/OpenMarket/tree/main/relay)

1. 点上面的按钮，登录 Cloudflare 和 GitHub。
2. 在 OM_CODE 里填一个自己想的开通码，要长一点，别人猜不到。
3. 点部署，等它完成，复制显示的网址，像 `https://openmarket-relay.名字.workers.dev`。
4. 在软件的“设置 → 同步”里选“自己搭一个中转”，填网址和开通码，点“开始同步”。
5. 点“添加设备”，用手机扫码。

不想用 GitHub 账号，也可以装好 [Node.js](https://nodejs.org)，在这个文件夹里依次运行：

```
npx wrangler login
npx wrangler deploy
npx wrangler secret put OM_CODE
```

## 让朋友也用

在第一台设备的“设置 → 同步”里点“复制邀请码”，发给朋友。想停止邀请，就换一个 OM_CODE，已经在用的朋友不受影响。

## 免费版够不够

免费版每天有 10 万次请求和 5 GB 空间（2026 年 12 月查的，[官方说明](https://developers.cloudflare.com/durable-objects/platform/pricing/)）。行情不经过这里，只有画线、自选这些小东西，自己用很难用完。超过以后当天不能同步，不会扣钱，设备上的内容也不会丢。

## 会不会一直跑、一直扣钱

- 免费版没有绑银行卡，扣不了钱。用完当天的额度就停，第二天再继续。不要点升级到付费版。
- 中转自己没有定时任务，也不会去连别的服务，只回应设备发来的消息。
- 每组设备一天最多处理 4000 次、写 10000 条、存 5000 万字，超过就停。
- 每台设备一分钟最多送 40 批，一天最多送 3000 批、连 1500 次。断线后越等越久，最长一分钟试一次。

## 在自己的电脑上试

```
OM_CODE=test node relay/local.mjs
```

在项目的根目录运行，同步页里填 `127.0.0.1:4320`。关掉以后内容就没了，只适合测试。
