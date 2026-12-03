# charade

[![CI](https://github.com/tomada1114/charade/actions/workflows/ci.yml/badge.svg)](https://github.com/tomada1114/charade/actions/workflows/ci.yml)

[English](../README.md) | **日本語**

棒人間がアイデアを演じる短い 2D アニメーションを、AI エージェントがコードで書くためのツールです。

<p align="center">
  <img src="media/debugging.gif" width="432" alt="深夜 3 時、バグに詰まった棒人間が頭を抱え、机に頭を打ちつけ、ひらめき、猛然とタイプして Enter を押し、画面が緑になって喜ぶ。">
</p>

Claude
Code などの AI コーディングエージェントにアイデアを伝えるだけで使えます。エージェントが TypeScript で短いシーンを書き、自分の出力したコマ画像を見て演技を確かめ、おかしなところを直して MP4 を書き出します。コードに触る必要はありませんが、自分で書くこともできます。

> [!NOTE]
> charade はまだ npm に公開していません。以下のコマンドは最初のリリース後に使えるようになります。

## 作例

<p align="center">
  <img src="media/coffee.gif" width="360" alt="机に突っ伏した棒人間がコーヒーをひと口飲み、目が覚め、タスクが終わるまで全速力でタイプする。">
</p>

[岩を動かす 3 つの方法（`docs/media/rock.mp4`）](https://github.com/tomada1114/charade/raw/main/docs/media/rock.mp4)：素手では動かず、てこなら少し動き、台車なら運んでいける。この動画のシーンは組み込みの語彙だけで書かれています（[`docs/media/rock.ts`](media/rock.ts)）。

## 必要なもの

- **Node.js 24 以上**。`node --version` で確認できます。
- **ffmpeg**（`PATH`
  上にあること）。MP4 を書き出すときだけ必要で、ほかのコマンドは ffmpeg なしで動きます。
- **AI コーディングエージェント**。Claude
  Code など、[Agent Skills](https://agentskills.io)
  を読めるもの。なくてもシーンは自分で書けます。

日本語を含むシーン中の文字は OS のフォント（macOS: ヒラギノ角ゴシック、Windows: 游ゴシック、Linux:
Noto Sans CJK）か、シーンで指定したフォントファイルで描かれます。

## インストール

**1. ffmpeg**（`ffmpeg -version` が動かない場合）

```sh
brew install ffmpeg            # macOS（Homebrew）
sudo apt install ffmpeg        # Debian, Ubuntu
winget install Gyan.FFmpeg     # Windows
```

**2. Agent
Skills**。エージェントがシーンの作り方を知るためのものです。npm ではなくこのリポジトリから入れます。どのエージェントに入れるかはコマンドが聞いてきます。

```sh
npx skills add tomada1114/charade
```

入るスキルは 2 つです。[`charade-scene`](../skills/charade-scene/SKILL.md)
はアイデアからクリップを作り、
[`charade-vocabulary`](../skills/charade-vocabulary/SKILL.md)
は自分用の動作・小道具・背景を追加します。

**3. charade 本体**はインストール不要です。`npx charade` が取得し、シーンの
`import "charade"`
もこのコマンド自身に解決されるので、空のフォルダで動きます。バージョンを固定したい場合やエディタの補完を使いたい場合は、プロジェクトの依存に追加してください。

```sh
pnpm add -D charade
```

パッケージは ESM のみです。

## クイックスタート

### エージェントに頼む

空のフォルダで Claude Code（またはほかのエージェント）を開き、クリップを頼みます。

> charade で短いクリップを作って。オフィスにいる棒人間が考え込み、ひらめいて喜ぶ。

あとは `charade-scene` スキルに沿って進みます。エージェントは `npx charade catalog`
で入っている語彙を読み、 `idea.ts` などのシーンファイルを書き、`npx charade check`
を実行し、コマを並べた画像（コンタクトシート）を見ておかしな点を直し、最後に
`npx charade render` で `idea.mp4` を書き出して場所を教えてくれます。

頼み方のコツ:

- セリフではなく動きと気持ちを伝える。伝えたいことは絵で見せます。
- 対比やビフォー・アフターなら最大 4 段まで使える。「3 段で、岩を動かす 3 つの方法」のように頼みます。
- 直したいところはふつうの言葉で。「喜び方をもっと大きく」「出だしをゆっくり」など。

### 自分で書く

次の内容を `idea.ts` として保存します。

```ts
import { scene } from "charade";

export default scene((stage) => {
  stage.backdrop("office");
  const hero = stage.actor({ name: "hero" });
  hero.do("think");
  const idea = hero.do("cheer", { mood: "happy" });
  stage.effect("sparkle", { on: hero, at: idea.start, duration: idea.duration });
});
```

チェックして、絵で確かめて、書き出します。

```sh
npx charade check idea.ts    # 問題点と、その直し方
npx charade sheet idea.ts    # idea.sheet.png：シーン全体のコマを並べた画像
npx charade render idea.ts   # idea.mp4
```

`npx charade catalog`
で組み込みの動作・表情・小道具・背景・エフェクト・効果音とそのパラメータを一覧できます。シーンの書き方は[リファレンス（英語）](reference.md)にあります。

### 効果音

シーンでは短い効果音を鳴らせます。音はコードで合成するので、音声ファイルを探したりライセンスを確かめたりする必要はありません。組み込みは
`pop`、`whoosh`、`thud`、`ding`、`sparkle`、`step`、`boing`、`slideUp`、`slideDown`、`buzzer`、`tada`、`click`、`drip`、`gaan`
の 14 個で、どれも `at` の時刻に始まり、それぞれの長さだけ鳴ります。

```ts
import { scene } from "charade";

export default scene((stage) => {
  const hero = stage.actor({ name: "hero" });
  hero.do("think");
  const idea = hero.do("cheer", { mood: "happy" });
  stage.sound("ding", { at: idea.marks.up, volume: 0.8 });
});
```

`npx charade check`
の出力の最後には、音ごとに時刻・コマ番号・ピーク音量を 1 行ずつ並べた一覧（キューリスト）が付き、同時に鳴る音が割れるときは警告が出ます。エージェントは音を聞けないので、`npx charade catalog --images`
は各効果音を画像
`sound.<name>.png`（波形の下にスペクトログラム、コマごとの目盛り付き）としても描きます。`render`
は音を AAC（48
kHz、モノラル）にまとめて書き出し、音のないシーンは無音のままです。自分の音は
`defineSound` で作り、`synthesize` の中で `tone`・`noise`・`partials` を呼びます。

組み込みの中には自分で音を出すものがあります。`throw` は手を離す瞬間に
`whoosh`、エフェクトの `impact`・`speedLines`・`sparkle`・`sweat` は始まりにそれぞれ
`thud`・`whoosh`・`sparkle`・`drip` を鳴らし、`walk` と `run` は `footsteps: true`
を指定すると足が着くたびに `step` を鳴らします。`do` と `effect` の `volume`
でその音量を変えられ、`0` にすると消音になります。

```ts
import { scene } from "charade";

export default scene((stage) => {
  const hero = stage.actor({ name: "hero" });
  const ball = stage.prop("ball");
  hero.do("walk", { from: -0.9, distance: 0.9, footsteps: true });
  const toss = hero.do("throw", { ball, volume: 0.5 });
  const landed = toss.marks.release + 0.45;
  stage.effect("impact", { on: { x: 1, y: 0 }, at: landed, duration: 0.4, volume: 0 });
});
```

自分で作る動作は `build` の中の `clip.sound` で、自分で作るエフェクトは `draw` と並べた
`sounds(clip, params, moment)` メソッドで音を鳴らします。どちらも `at`
はその動作・エフェクトの始まりから数えます。

## コマンド

| コマンド                                | 内容                                                      | ffmpeg |
| --------------------------------------- | --------------------------------------------------------- | ------ |
| `npx charade render <scene.ts>`         | MP4（H.264, yuv420p）をシーンの隣に書き出す               | 必要   |
| `npx charade check <scene.ts>`          | 問題点を直し方つきで報告する                              | 不要   |
| `npx charade sheet <scene.ts>`          | シーン全体のコマを並べた PNG を書き出す                   | 不要   |
| `npx charade frame <scene.ts> --at 1.5` | 1 コマを PNG で書き出す（`--at` は `1.5s` や `45f` も可） | 不要   |
| `npx charade catalog [name]`            | 語彙を一覧する。`--images` で各項目のサンプル画像も描く   | 不要   |

`npx charade <command> --help` で各コマンドのオプションが見られます。どのコマンドも
`--json`
を受け付けます。終了コードは 0 が成功、1 がエラーの指摘あり、2 が実行できなかった場合です。

## もっと知る（英語）

- [リファレンス](reference.md) — シーンを手で書く方法、自分の語彙の作り方、API の全体。
- [`charade-scene` スキル](../skills/charade-scene/SKILL.md)
  — エージェントがたどる手順。
- [要件](product/requirements.md) — charade が何で、何でないか、その理由。

開発への参加は [CONTRIBUTING.md](../CONTRIBUTING.md)（英語）を見てください。

## ライセンス

コードは [MIT](../LICENSE) © tomada。キャラクター・小道具・背景と `docs/media/`
以下のメディアは自作で、
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/deed.ja)
でパブリックドメインに提供しています。
