#### speech.cpp を使う場合

1. 音声合成モデルを指定して `speech serve` を起動します。`--cors-origin` に、ブラウザで開いている SillyTavern のオリジンを指定してください。`localhost` と `127.0.0.1` は別のオリジンです。

   ```powershell
   speech serve irodori-tts-v5-pdd4 --add-voice sample=sample.voice.gguf --cors-origin http://127.0.0.1:8000
   ```

2. SillyTavern の **TTS** を有効にして **speech.cpp (Streaming)** を選びます。接続先 URL（既定値 `http://127.0.0.1:8080`）を確認し、**接続テスト**を実行します。
3. **既定の音声**に `sample` などを選びます。キャラクターに固有の音声を割り当てる場合や、SillyTavern のメニューから通常の読み上げを使う場合は、TTS の音声割り当ても設定してください。

読み上げ速度、Seed、話し方の指示と動的感情タグは、サーバーのモデルが対応する場合に使えます。