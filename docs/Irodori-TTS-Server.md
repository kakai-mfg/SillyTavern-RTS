# Irodori-TTS-Serverのセットアップ
## Irodori-TTS-Server導入
> [!NOTE]
> [公式の導入手順](https://github.com/Aratako/Irodori-TTS-Server#installation)も参照してください。

1. uvが導入されていない場合は、uvを導入します。圧縮音声形式を使用する場合は、別途FFmpegも導入してください。
   ```bash
   # Linuxの場合
   curl -LsSf https://astral.sh/uv/install.sh | sh

   # Windowsの場合
   winget install --id=astral-sh.uv  -e
   ```

2. 適当な場所に`git clone`します。
    ```bash
    git clone https://github.com/Aratako/Irodori-TTS-Server.git
    cd Irodori-TTS-Server
    ```

3. どの環境で実行するかにより、1つだけ選択して`uv sync`します。
    ```bash
    uv sync --extra cu128  # NVIDIA CUDA 12.8(NVIDIA GPUの場合)
    uv sync --extra rocm   # Linux上のAMD ROCm(AMD GPUの場合)
    uv sync --extra cpu    # CPUのみ
    ```
> [!TIP]
> 実用的な速度でリアルタイム合成を行うには、CUDAまたはROCm対応GPUを用意することを推奨します。

## Irodori-TTS Server環境設定
1. `Irodori-TTS-Server`フォルダ内の`.env.example` を `.env` にリネームしてコピーします。

2. 以下の通り`.env`ファイルを編集・追記します。SillyTavernのページが別のポートを使用している場合は `8000` の部分を置き換えてください。
    ```dotenv
    IRODORI_CORS_ORIGINS=["http://127.0.0.1:8000","http://localhost:8000"]
    IRODORI_PRELOAD=true
    ```
> [!NOTE]
> 各設定値の説明は以下の通りです。
>
> - `IRODORI_CORS_ORIGINS`:どのWebページからIrodori-TTS Serverへのアクセスを許可するかを指定する設定です。
>    - SillyTavernを動かすPCと、アクセスするPCが同じ場合は、`http://127.0.0.1:8000`、`http://localhost:8000`を設定します。
>    - アクセスだけスマホや別のPC等で動かす場合、SillyTavernのPCのIPアドレスを指定します。例えば、`http://192.168.1.1:8000`などです。
>       - IPアドレスは、SillyTavernのPC上でPowershellを用いて`ipconfig`コマンドにより調べられます。
> - `IRODORI_PRELOAD`:Irodori-TTS-Server起動時に、モデルをロードするかの設定です。既定値は `false` で、最初のリクエスト時にロードします。リアルタイム用途では`true`を推奨します。

> [!TIP]
> - `IRODORI_HF_CHECKPOINT`で、HuggingFaceの音声合成用モデルを指定できます。
> - `IRODORI_CHECKPOINT`で、ローカルに保存されている音声合成用モデルを指定できます。

## Irodori-TTS Server起動
1. 次のコマンドでサーバーを起動します。
    ```bash
    uv run --no-sync python -m irodori_openai_tts --host 127.0.0.1 --port 8088
    ```

2. SillyTavernで **拡張機能** → **TTS** を開き、以下の通り設定します。
    - Select TTS Provider: `Irodori TTS (Streaming)`
    - **Enabled** にチェックを入れる
    - Server URL: `http://127.0.0.1:8088`
    - **Real-time Streaming** にチェックを入れる

## 音声の追加と一覧取得
### 音声の仕様
- Irodori-TTS Serverでは、`voices` ディレクトリに入っている音声ファイルをクローニングして使用することができます。
  - 音声ファイルは起動前でも起動後でも追加できます。
  - ファイル名から拡張子を除いた部分がVoice IDになり、SillyTavernから指定できるようになります。

```text
Irodori-TTS-Server/
└── voices/
    ├── alice.wav   -> alice
    ├── bob.flac    -> bob
    └── cached.pt   -> cached
```

> [!NOTE]
> - 一般的な音声ファイル（`.wav`、`.flac`、`.mp3`、`.m4a`、`.ogg`、`.opus`、`.aac`、`.webm`）と、潜在表現の参照ファイル（`.pt`、`.pth`、`.speaker.safetensors`）に対応しています。
> - 個別に検出された各ファイルは、それぞれ別の音声として扱われます。
> - 複数のクリップを永続的に1つの音声として扱う場合は、公式サーバーのドキュメントに従って `voices/voices.json` にエイリアスを定義してください。

### 音声の指定方法

1. Irodori-TTS Serverを起動します。
2. SillyTavernの **拡張機能** → **TTS** パネルで、**Reload**ボタンを押します。
3. 各user、characterの欄が表示され、`voices` ディレクトリに入っている音声が指定できるようになります。(各user、characterの名前は、ペルソナ管理及びキャラクター管理で設定した名前になります。)
4. 音声を追加・削除した時も、**Reload**ボタンを押すことで更新できます。

## 実行
以上で、LLMとの会話時にIrodori-TTSによるほぼリアルタイム音声合成が動くようになるはずです。

**Enjoy!**

---

## レイテンシ設定
音声合成が遅い、もしくは音質が悪い場合は、レイテンシ設定を見直してください。
レイテンシ設定は、SillyTavernの **拡張機能** → **TTS** パネルから設定できます。
> [!TIP]
> 最初は、プリセットから選んで、それでも不満がある場合は、Customプリセットで詳細な値を詰めていくとよいでしょう。

### レイテンシープリセット
レイテンシにはプリセットがあります。以下の通りです。
> [!TIP]
> まず **Realtime** を使用してください。合成処理が対応する音声の再生時間より常に早く完了する場合は、品質向上のために **Balanced** を試してください。

| プリセット名 | 拡張機能が送信するサンプリング項目 | 備考 |
|---|---|---|
| **Realtime** | `num_steps = 6`、`schedule_mode = sway`、`Sway coefficient = -1.0`|拡張機能の既定値です。 |
| **Balanced** | `num_steps = 12`、`schedule_mode = sway`、`Sway coefficient = -1.0`|低速ですが、品質が向上する可能性があります。 |
| **Server default** | `num_steps`、`schedule_mode`、`Sway coefficient`について、Irodori-TTS-Serverが設定済みの既定値(`.env`の値)を使用します。 |
| **Custom** | 以下の詳細設定で設定された値を使用します。 |

### 詳細設定
[Irodori-TTSのパラメータガイド](https://github.com/Aratako/Irodori-TTS/blob/main/docs/parameters.md)も参考にしてください。

| 項目名 | 既定値 | 許容範囲 | 説明 |
|---|---|---|---|
| **Steps** | `6` | 1～200の整数 | 音声を完成させるまでの反復計算回数です。多いほど音質が良くなり、生成に時間がかかります。`custom` Presetの場合のみ使用します。 |
| **Schedule** | `sway` | `sway` または `linear` | Stepsを生成過程のどこへ配分するかを決めます。`custom` Presetの場合のみ使用します。 |
| **Sway coefficient** | `-1.0` |  | `schedule_mode = sway`でStepsをどの程度・どちら側へ偏らせるかを指定します。`custom` Presetの場合のみ使用します。 |
| **Seed** | 空 | 0以上の整数 | 再現可能な任意のSeedです。 |
| **Base Caption** | 空 | - | 音声／スタイルの土台を説明するキャプションです。動的感情が有効な場合、固定の感情Captionがリクエスト単位で追記されます。 |
| **Enable dynamic emotion tags** | OFF | - | `tts-emotion` コメントを解析し、文ごとのCaptionへ感情を反映します。 |
| **Comma split** | `0` | `0`(OFF)または10～200 | 長い節を読点で区切って出力できるようにします。最初の節が長く、はっきりとした遅延が生じる場合にのみ有効にしてください。必要な場合は30から試してください。 |
| **Maximum chunk** | `120` | 20～500 | 句読点の到着が遅い場合に、リアルタイム分割を強制するチャンク数 |
| **Timeout seconds** | `120` | 5～300 | 音声一覧取得または音声合成の各リクエストに対するブラウザ側のタイムアウト秒数 |