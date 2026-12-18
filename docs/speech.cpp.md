# speech.cppのセットアップ
## speech.cppのインストールと起動
1. [インストール方法](https://github.com/nyosegawa/speech.cpp#install)に従いインストールしてください。

2. `speech serve`コマンドでspeech.cppをサーバーとして起動します。例えば以下のような感じです。
   - `--cors-origin`に、ブラウザで開いているSillyTavernのオリジンを指定してください。例えばSillyTavernを`http://127.0.0.1:8000`で開いている場合、`--cors-origin http://127.0.0.1:8000`と指定してください。

   ```bash
   speech serve irodori-tts-v5-pdd4 --device gpu --add-voice me=me.voice.gguf --cors-origin http://127.0.0.1:8000
   ```
## SillyTavernでの設定
1. SillyTavernの **拡張機能** → **TTS** に移動し **Enabled** を選択、 **speech.cpp (Streaming)** を選びます。接続先URL（既定値は`http://127.0.0.1:8080`）を確認し、**接続テスト**を実行します。
![alt text](image.png)

1. **既定の音声** を選択します。これらの音声は、起動時に`--add-voice`オプションで指定したものが使用できます。
![alt text](image-1.png)
   - キャラクターに固有の音声を割り当てる場合や、SillyTavern のメニューから通常の読み上げを使う場合は、TTS の音声割り当ても設定してください。
   ![alt text](image-2.png)

読み上げ速度、Seed、話し方の指示と動的感情タグは、サーバーのモデルが対応する場合に使えます。