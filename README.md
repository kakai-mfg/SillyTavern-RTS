# SillyTavern-RTS

## Overview
SillyTavernのTTS機能はLLMからの回答が完了した後に音声が生成される形式ですが、それを「**音声チャンクおきにTTSさせる**」ことで、よりリアルタイムな応答を目指し、没入感を高めます。

以下のTTSエンジンに対応します。

| TTSエンジン | 特徴 |
|---|---|
| [Irodori-TTS-Server](https://github.com/Aratako/Irodori-TTS-Server) | Irodori-TTSモデルを使用した高品質なOpenAI互換TTS APIエンジン |
| [speech.cpp](https://github.com/nyosegawa/speech.cpp) | 音声合成や文字起こし、VADを実行できるggmlベースのC++製TTSエンジン |
| [irodori-cpu](https://github.com/nyosegawa/irodori-cpu)(対応予定) | GPUやPythonを使わずにIrodori-TTS v5を動作させる高速C++ランタイム |

## Features
### 音声チャンク単位のリアルタイム音声ストリーミング
- 音声チャンクを検出し、TTSエンジンへ順次送信します。
- 再生と合成を並行させつつ、FIFOキューで順序を維持します。

### 音声同期テキスト表示
- 生成本文を音声チャンクの再生タイミングに合わせて段階表示します。
- これにより、音声と文章表示が同期し、よりリアルタイム感を高めることができます。

### 動的感情タグ
* 本文中に `<!--tts-emotion name="..." intensity="..."-->` 形式で感情を付与でき、TTSエンジンへ感情表現として反映します。
* `neutral`〜`tender` まで10種類の感情に対応し、リアルタイムストリーミングの他、通常のナレートや再読み上げでも利用できます。

## How to use
### 1. 拡張機能のインストール

1. SillyTavernのGUIより、**拡張機能** → **拡張機能のインストール** メニューに移動
2. 次のURLを入力してインストール(Branch／Tag欄は空欄)
    ```
    https://github.com/kakai-mfg/SillyTavern-RTS.git
    ```

### 2. TTSエンジンの用意
使用するエンジンに応じて、次の手順を参照してください。

| TTSエンジン | 特徴 |
|---|---|
| Irodori-TTS-Server | [Irodori-TTS-Server.md](docs/Irodori-TTS-Server.md) |
| speech.cpp | [speech.cpp.md](docs/speech.cpp.md) |
| irodori-cpu | 対応予定 |

> [!TIP]
> 低レイテンシで合成するにはGPUを推奨します。CPUでも推論できますが、再生速度に合成が追いつかない場合があります。

## File structure

```text
SillyTavern-RTS/
├── README.md                    本ファイル
├── LICENSE                      ライセンス
├── index.js                     拡張機能の起動と停止処理
├── manifest.json                拡張機能のメタデータ
├── package.json                 モジュール形式とテストコマンドの定義
├── style.css                    音声同期テキスト表示及び設定画面のスタイル
├── docs/
│   ├── Irodori-TTS-Server.md    Irodori-TTS-Serverのセットアップ
│   └── speech.cpp.md            speech.cppのセットアップ
├── src/                         ソースコード
└── test/                        Node.jsやChromiumのテスト
```
