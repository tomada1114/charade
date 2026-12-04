# charade

[![CI](https://github.com/tomada1114/charade/actions/workflows/ci.yml/badge.svg)](https://github.com/tomada1114/charade/actions/workflows/ci.yml)

[English](../README.md) | **日本語**

棒人間がアイデアを演じる短い 2D アニメーションを、AI エージェントがコードで書くためのツールです。

<p align="center">
  <img src="media/debugging.gif" width="432" alt="深夜 3 時、バグに詰まった棒人間が頭を抱え、机に頭を打ちつけ、ひらめき、猛然とタイプして Enter を押し、画面が緑になって喜ぶ。">
</p>

Claude
Code などの AI コーディングエージェントにアイデアをひとこと伝えるだけ。エージェントがシーンを書き、自分でコマを見て直し、MP4 を渡してくれます。コードに触る必要はありません。

## 作例

<p align="center">
  <img src="media/coffee.gif" width="360" alt="机に突っ伏した棒人間がコーヒーをひと口飲み、目が覚め、タスクが終わるまで全速力でタイプする。">
</p>

[岩を動かす 3 つの方法（`docs/media/rock.mp4`）](https://github.com/tomada1114/charade/raw/main/docs/media/rock.mp4)：素手では動かず、てこなら少し動き、台車なら運んでいける。この動画のシーンは組み込みの語彙だけで書かれています（[`docs/media/rock.ts`](media/rock.ts)）。

## はじめかた

Node.js 24 以上と、[Agent Skills](https://agentskills.io) を読める AI
コーディングエージェント（Claude Code、Codex など）が必要です。

**1. ffmpeg を入れる**。MP4 の書き出しに使います（`ffmpeg -version` が動くなら不要）。

```sh
brew install ffmpeg            # macOS
sudo apt install ffmpeg        # Debian, Ubuntu
winget install Gyan.FFmpeg     # Windows
```

**2. スキルをエージェントに入れる**。

```sh
npx skills add tomada1114/charade --skill charade-scene charade-vocabulary
```

どのエージェントに入れるかを聞かれます。`--skill` で charade が配布する 2
つのスキルだけを選び、このリポジトリ自身の開発用スキルは入れません。

**3. クリップを頼む**。空のフォルダでエージェントを開き、こう頼みます。

> charade で短いクリップを作って。オフィスにいる棒人間が考え込み、ひらめいて喜ぶ。

これだけです。charade 本体のインストールは不要で、エージェントが `npx`
で動かし、`idea.mp4` の場所を教えてくれます。

ほかにも 1 行で頼めます:

- `charade で、動かない岩を押し続けて、あきらめて座り込むクリップを作って`
- `charade で 2 段の比較を作って。箱を手で運ぶ人と、台車で運ぶ人`
- `スライド用に 5 秒の charade クリップを作って。電球がチーンと光る`
- `charade で、遅刻して汗をかきながら走る人のクリップを作って`
- `idea.ts の喜び方をもっと大きくして、ひらめいたときにチーンと鳴らして`
- `charade に傘がないので追加して、傘を開く人のクリップを作って`

頼み方のコツ:

- セリフではなく動きと気持ちを伝える。伝えたいことは絵で見せます。
- 対比やビフォー・アフターなら最大 4 段まで使える。「3 段で、岩を動かす 3 つの方法」のように頼みます。
- 直したいところはふつうの言葉で。「喜び方をもっと大きく」「出だしをゆっくり」「ひらめいたときにチーンと鳴らして」など。

## 自分で書く

シーンは短い TypeScript ファイルです。次の内容を `idea.ts` として保存します。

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
npx @tomada1114/charade check idea.ts    # 問題点と、その直し方
npx @tomada1114/charade sheet idea.ts    # idea.sheet.png：シーン全体のコマを並べた画像
npx @tomada1114/charade render idea.ts   # idea.mp4
```

| コマンド                                            | 内容                                                      |
| --------------------------------------------------- | --------------------------------------------------------- |
| `npx @tomada1114/charade render <scene.ts>`         | MP4 をシーンの隣に書き出す（ffmpeg が必要なのはこれだけ） |
| `npx @tomada1114/charade check <scene.ts>`          | 問題点を直し方つきで報告する                              |
| `npx @tomada1114/charade sheet <scene.ts>`          | シーン全体のコマを並べた PNG を書き出す                   |
| `npx @tomada1114/charade frame <scene.ts> --at 1.5` | 1 コマを PNG で書き出す（`--at` は `1.5s` や `45f` も可） |
| `npx @tomada1114/charade catalog [name]`            | 組み込みの動作・小道具・効果音などを一覧する              |

どのコマンドも `--help` と `--json`
を受け付けます。終了コードは 0 が成功、1 がエラーの指摘あり、2 が実行できなかった場合です。

## もっと知る（英語）

- [リファレンス](reference.md) —
  API の全体。効果音、文字とフォント、自分で作る動作・小道具・背景。
- [`charade-scene` スキル](../skills/charade-scene/SKILL.md)
  — エージェントがたどる手順。[`charade-vocabulary`](../skills/charade-vocabulary/SKILL.md)
  は自分用の動作・小道具・背景を追加します。
- [要件](product/requirements.md) — charade が何で、何でないか、その理由。

開発への参加は [CONTRIBUTING.md](../CONTRIBUTING.md)（英語）を見てください。

## ライセンス

コードは [MIT](../LICENSE) © tomada。キャラクター・小道具・背景と `docs/media/`
以下のメディアは自作で、[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/deed.ja)
でパブリックドメインに提供しています。
