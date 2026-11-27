# 学校PC引き継ぎガイド（LOS METRO // V）— 2026-11-27 01:50 時点

> [!IMPORTANT]
> **最初に必ず読むこと：今回の最終改修（第2段階）は「ブラウザでの動作確認をしていない」状態で保存されています。**
> 学校で再開したら、まず下の「4. 最初に確かめること」を実行してください。

---

## 1. 開発が途中で中断された理由

- 2026-11-27 深夜、4体のサブエージェントで「第2段階AAA改修」を並列で進めていた途中で、
  **AIモデル（Gemini）の使用上限（クォータ）に到達**し、4体すべてが途中で停止しました。
  （エラー：`RESOURCE_EXHAUSTED (429) Individual quota reached`、約4時間でリセット）
- さらに、画面確認用のブラウザ担当サブエージェントも同じ理由で起動できず、**改修後の動作確認ができませんでした。**
- ユーザーの判断で「確認せずに保存し、問題があれば学校で直す」ことになりました。
- 各サブエージェントが「書き込み途中で止まってファイルが壊れていないか」は、作業記録を読んで確認済みです（下記2）。
  ただし **実際にブラウザで動かしての確認は未実施** です。

---

## 2. 今回（第2段階）で各ファイルに何が反映されたか

| ファイル | 状態 | 内容 |
|---|---|---|
| `src/graphics.js` | ✅ 反映済み（未確認） | 旧 Preetham `Sky` を廃止し、自作の「Rockstar風 大気＋雲シェーダー空ドーム」（`buildRockstarSkyDome`）に置き換え。時間帯ごとの色（`TOD_CONFIGS` に `skyZenith` 等を追加）、夜の三日月、GTAOを半分の解像度にして軽量化。`import { Sky }` と `nightSkyDome` は削除済み。 |
| `src/vehicles.js` | ✅ 反映済み（未確認） | フェラーリのくすんだ茶色問題を修正（`createPaintMaterial` / `repaintVehicle` を metalness 0.12・クリアコート強化・sheen 0 に）。丸型テールランプとナンバープレート枠（`createFramedLicensePlate`）、車体の表面位置を測る `sampleHullEndZ` / `sampleHullSideX` を追加。ナンバーテクスチャ高解像度化、マフラー先端の穴。 |
| `src/interiors_heists.js` | ✅ 一部反映（未確認） | 大理石柱を2メッシュに統合（`mergeBufferGeos`）、銀行用の石壁・アーチ窓テクスチャ関数追加、ダイヤ・腕時計ショーケース刷新、スーパー・ダイナー・質屋の内装を `createCullableIndoorGroup` に移動、質屋の天井パネル追加。**未反映**：パトカーの赤青ライト（PointLight）、ヘリの低空化、遠い内装を隠す処理（`ctx.cullableInteriors` を使った表示切替は `updateHeistsAndPolice` にまだ入っていない＝常に表示されるだけで壊れはしない）。 |
| `src/world.js` | ⏸ 変更なし | 編集を書き込む直前に止まったため、第1段階の状態のまま。ドローコール削減（ビル6面マテリアル配列の統合、ヤシの木のインスタンス化）、海の白飛び、ビーチの監視塔、Vinewoodの丘と `LOS METRO` 看板の中央寄せ、道路のひび割れ模様の除去は **すべて未着手**。 |
| `src/characters.js` | ⏸ 変更なし | ファイルを読んだだけで止まった。SFアーマー体型のスーツ化、人間らしい頭部・髪・サングラス、ダッフルバッグ位置、指・銃の構えの自然化は **すべて未着手**。 |
| `src/main.js` / `styles.css` | ✅ 反映済み（第2段階の前半で確認前に変更） | タイトル画面のカメラ、QAビューでの主人公フェラーリの赤塗り・パトカー3台＋ヘリ配置、HUDの手配度表示の整理。 |

---

## 3. バックアップの場所

- **改修前（最初の状態）のバックアップ**：`D:\GTA\los-metro-v_backup_20261126_before`（59ファイル・約17MB）
  - USBのドライブ文字が学校で `E:` や `F:` になっていたら、そのドライブの `GTA\los-metro-v_backup_20261126_before` です。
- どうしても動かない場合は、壊れたファイルだけをこのバックアップからコピーして戻せます。
  （ただし第1段階の修正（黒画面NaN修正など）も消えるので、できればエラーを直す方を優先）

---

## 4. 学校で最初に確かめること（チェックリスト）

1. サーバー起動：このフォルダで PowerShell を開き
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\tools\server.ps1
   ```
   → ブラウザで `http://127.0.0.1:8765/?qa=1` を開く。
2. **F12 で開発者ツールのコンソールを開き、赤いエラーが出ていないか確認**。特に疑わしいもの：
   - `graphics.js` の空シェーダー（GLSLコンパイルエラー、`uniforms` が undefined）
   - `main.js` など他のファイルが旧 `Sky` の `sky.material.uniforms.sunPosition` / `turbidity` を使っていないか
   - `vehicles.js` の `mats.tailRubyLens` / `mats.plateFerrari` / `createFramedLicensePlate`
   - `interiors_heists.js` の `createStoreClerk(..., parentGroup)` 呼び出し、`SIREN_POOL_GEO`
3. 画面上部のQAバー（`FPS | Calls | Tris | NaN | View`）で、各ボタン（Title / Downtown / Supercar / Drive / Beach / Vinewood / NightChase / Bank / Jewelry）を順に押し、
   - `NaN:0` のままか
   - 画面が真っ黒・真っ白になっていないか、空が表示されているか
   - フェラーリが鮮やかな赤に見えるか
   - 宝石店・質屋の内装に、部屋を横切る板などの変な物体がないか
   を確認。
4. 通常URL `http://127.0.0.1:8765/` でも起動・プレイできるか確認。

---

## 5. 学校PCでの再開プロンプト（そのまま貼り付け）

```text
すべての返答は自然な日本語でお願いします。

ワークスペース（los-metro-v）の HANDOVER_SCHOOL.md と HANDOVER_HOME.md と ARCHITECTURE.md を読んでください。
前回は第2段階AAA改修の途中で、AIの使用上限によりサブエージェントが停止し、ブラウザでの動作確認ができないまま保存しました。

次の順で進めてください：
1. tools/server.ps1 でサーバーを起動し、browserサブエージェントで http://127.0.0.1:8765/?qa=1 を開き、
   コンソールエラー・NaN・各QAビュー（Title〜Jewelry）のFPS/Calls/見た目を確認。エラーがあれば最優先で修正。
2. HANDOVER_SCHOOL.md の「2.」で未着手になっている改修を、ファイル担当を分けたサブエージェントで再開：
   - world.js：ドローコール削減（ビルの6面マテリアル配列を廃止し材質ごとに統合、ヤシの木のInstancedMesh化）、海の白飛び修正、ビーチの監視塔、Vinewoodの丘と LOS METRO 看板の中央寄せ、道路のひび割れ模様の除去
   - characters.js：SFアーマー体型をスーツ体型に、人間らしい頭部・髪・サングラス、ダッフルバッグを背中の下側へ、指と銃の構えを自然に
   - interiors_heists.js：パトカーの赤青PointLight、ヘリ低空化、ctx.cullableInteriors による遠景内装の非表示処理、銀行外装の石造化の残り
3. 改修後、もう一度ブラウザで確認し、辛口批評サブエージェントによる再採点と、実際のGTA5スクリーンショットとのブラインド比較を行う。
```

---

## 6. 参考：前回までの到達点（第1段階・確認済み）

- 黒画面（NaN）バグ、GTAOシェーダーエラー、質屋・宝石店の部屋を横切る巨大な板、ヘリのサーチライトによる画面の白飛び、などを修正し、**第1段階の時点ではコンソールエラー0・NaN:0 を確認済み**。
- 辛口批評サブエージェントの第1段階の評価は **3.5 / 10**（GTA5 PC最高画質を基準として）。主な減点：ドローコール約4,700（24FPS）、空の白飛び、車のライト類が車体に埋もれる、フェラーリが茶色く見える、キャラクターがSF兵士に見える、銀行の外観が白い箱。
