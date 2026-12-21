# 姿勢人偶：用手機相機捕捉動作的繪畫參考人偶

打開手機相機擺出動作，畫面中的 3D 木製人偶會即時跟著你動。凍結姿勢後可以旋轉、俯視、仰視，調整光源和透視，當作畫畫的參考。

## 功能

- **即時動作捕捉**：使用 MediaPipe Pose 在瀏覽器內偵測 33 個身體關節，影像不會上傳。
- **3D 繪畫人偶**：可拖曳旋轉、雙指縮放，提供正面、側面、背面、俯視、仰視快捷視角。
- **倒數凍結**：把手機放好，按「倒數」（3–30 秒）後走到鏡頭前擺姿勢，時間到自動凍結（有提示音）；倒數中再按一次可以取消。
- **靜止自動凍結**（設定裡開啟）：擺好姿勢後保持不動 1–5 秒就自動凍結，不用回去按手機。
- **手動調整姿勢**（工具列「調整」）：點關節圓圈後拖曳來彎曲；「扭轉」滑桿讓部位繞自己的軸轉（翻手掌、轉頭、扭腰）；虛線大圓圈可旋轉或傾斜全身；手勢預設（放鬆、握拳、張開、食指、比 YA、讚、OK）；可以復原／重做。
- **鏡頭傾斜校正**：鏡頭仰拍或斜放時，站直一下就能自動校正，也可以手動調整前後／左右角度。
- **回放**：凍結後可以拖曳下方的回放條，選回最近 20 秒內任何一刻的姿勢。
- **從照片取姿勢**：上傳一張人物照片，人偶會套用照片裡的動作。
- **解剖人偶（預設）**：專業的人體基礎網格（MakeHuman，CC0），有男、女、男（肥胖）、女（肥胖）四種體型，肌肉、手、腳、臉部結構都正確，關節使用平滑蒙皮權重，彎曲時自然不破面。可在設定的「人偶模型」切換，也可以換成簡易木偶，或載入你自己的 `.glb`（例如從 Mixamo 下載的角色）。MediaPipe 的關節會換算成骨骼旋轉來驅動模型，見下方〈骨骼對應表〉。
- **比例預設**：寫實男性、寫實女性（7.5 頭身）、英雄（8 頭身）、Q 版（3 頭身）。骨長固定，不會因偵測誤差變形。
- **手指偵測**：每隻手 5 根手指、每指 3 節，跟著你的手勢彎曲。先用全身姿勢找出兩隻手的位置，再各自裁切放大偵測，所以全身入鏡時手很小也找得到，不會配錯左右手，也不會把其他東西誤認成手。手靠近鏡頭特寫（畫面中沒有全身）時，改為偵測整個畫面，只更新手指。
- **視野面板**：透視強度 0–100（0 接近正交、100 超廣角，附等效焦距）、俯瞰／仰視／正面／背面／左側／右側、儲存鏡頭視角、對焦到頭／手／腳等部位。
- **網格與視平線**：地面、正面、側面網格（一格＝一個頭高），視平線會標出眼睛高度。
- **參考照片**：可選「放在場景中」（照片像浮在半空的板子，跟著視角轉動、遠近變化）或「固定在畫面上」；放在人偶後面（當背景）或蓋在上面，可調透明度、拖曳移動、雙指縮放／旋轉、左右翻轉，截圖會連照片一起輸出。
- **繪畫輔助**：頭部十字結構線、軀幹中線、可調光源方向和高度、投射陰影。
- **材質與背景**：木頭、白模、灰模、藍色；背景有深灰、米白、純白、黑、綠幕，也可以用亮度滑桿從黑色調到白色，或自訂任何顏色。
- **姿勢庫**：儲存姿勢（附縮圖）到瀏覽器，可匯出或匯入 JSON。
- **截圖**：輸出 PNG，手機上可以直接分享。

## 使用方式

手機瀏覽器只會在 **HTTPS** 網址下開放相機，所以需要放到 HTTPS 網站上：

### GitHub Pages（建議）
1. 把這個分支合併到 `main`。
2. 到 repo 的 **Settings → Pages**，把 **Source** 設為 **GitHub Actions**。
3. 推送後，`.github/workflows/pages.yml` 會自動部署，網址類似 `https://<帳號>.github.io/pose/`。
4. 用手機打開網址，按「相機」並允許相機權限。也可以從瀏覽器選單「加到主畫面」，當成 App 使用。

### 本機測試
```bash
python3 -m http.server 8000
# 電腦瀏覽器打開 http://localhost:8000
```
（localhost 可以使用相機；手機要連同一個網址時需要 HTTPS，例如用 ngrok 或 Cloudflare Tunnel。）

## 拍攝小技巧
- **手機或 iPad 放在地上往上拍、或是斜放時**：到「設定 → 鏡頭傾斜校正」按「校正站直」，倒數後站直 1 秒，人偶就不會整個歪掉。位置沒變的話校正會一直保留。
- 讓**全身入鏡**，人和手機距離 2–3 公尺效果最好。
- 光線充足、背景單純，偵測會比較穩定。
- 只拍半身時，開著「只更新看得見的身體部位」，下半身會保持原本的姿勢。
- 動作抖動的話，把「動作平滑」調高；想要反應快一點就調低。

## 骨骼對應表（MediaPipe → Mixamo）

MediaPipe 編號：0 鼻、7/8 左右耳、11/12 左右肩、13/14 肘、15/16 腕、17/18 小指根、19/20 食指根、23/24 髖、25/26 膝、27/28 踝、31/32 腳尖。

| 骨骼 | 方式 | 骨頭方向（父關節 → 子關節） | 決定扭轉的第二個方向 |
|---|---|---|---|
| Hips | basis | 髖中點(23,24) → 肩中點(11,12) | 右髖 24 → 左髖 23 |
| Spine | basis | 髖中點 → 肩中點 | 髖連線與肩連線 1/3 混合 |
| Spine1 | basis | 髖中點 → 肩中點 | 髖連線與肩連線 2/3 混合 |
| Spine2 | basis | 髖中點 → 肩中點 | 右肩 12 → 左肩 11 |
| Neck | basis | 肩中點 → 耳中點(7,8) | 右肩 → 左肩 |
| Head | basis | 臉前方(鼻 − 耳中點) × 耳連線 | 右耳 8 → 左耳 7 |
| LeftShoulder | rest | 維持休息姿勢 | — |
| LeftArm | basis | 肩 11 → 肘 13 | 手肘轉軸＝上臂 × 前臂 |
| LeftForeArm | swing | 肘 13 → 腕 15 | — |
| LeftHand | basis | 腕 15 → 食指根 19／小指根 17 中點 | 小指根 → 食指根 |
| LeftHand{Thumb,Index,Middle,Ring,Pinky}1–3 | swing | 手部偵測 21 點的每一節 | — |
| LeftUpLeg | basis | 髖 23 → 膝 25 | 膝蓋轉軸＝大腿 × 小腿 |
| LeftLeg | swing | 膝 25 → 踝 27 | — |
| LeftFoot | basis | 踝 27 → 腳尖 31 | 小腿上方向 × 腳掌 |
| LeftToeBase | rest | 維持休息姿勢 | — |
| Right… | 同左 | 用 12/14/16/18/20/22/24/26/28/30/32 | |

- **basis**：用「骨頭方向」和「第二方向」兩個向量決定完整旋轉（包含扭轉）。
- **swing**：只用骨頭方向，從父骨骼目前的姿勢做最小旋轉（前臂、小腿、手指不需另外決定扭轉）。
- **rest**：保持模型原本的休息姿勢。
- 骨骼名稱會正規化：`mixamorig:Hips`、`mixamorigHips`、`mixamorig1:Hips` 都當作 `Hips`。

### 骨骼初始方向和座標系不同的處理

1. **座標系**：MediaPipe world landmarks 是 x 右、y 下、z 遠離鏡頭，先轉成 (x, −y, −z)，變成「y 上、z 朝鏡頭」的姿勢空間。
2. **模型朝向**：載入後從骨架本身量出模型的「左」（RightUpLeg → LeftUpLeg）、「上」（Hips → Head）和「前」，算出對齊用的旋轉。Z 朝上（Blender 匯出）或面向 −Z 的模型都會自動轉正，所以不用管模型原本用什麼軸。
3. **骨骼初始方向**：每根骨頭的本地軸都不一樣（Mixamo 常是 Y 軸沿骨頭，但其他工具不一定）。所以不假設任何骨頭軸，而是在綁定姿勢（bind pose）時量出每根骨頭在模型空間中實際指向哪裡（到子骨骼的方向 dir₀，加上第二方向 hint₀）。驅動時求出把 (dir₀, hint₀) 轉到偵測方向 (dir₁, hint₁) 的旋轉 R，模型空間旋轉＝R × 休息旋轉，再換成本地旋轉：local＝父骨骼模型旋轉⁻¹ × 模型空間旋轉。這樣 T-pose、A-pose，或骨頭軸被任意轉過的模型，都會得到同一個姿勢（測試時把骨骼休息旋轉亂轉過，結果完全一樣）。
4. **尺寸與著地**：模型縮放到 1.75 m，每一幀都把最低的腳部骨頭貼回地面。

### 使用自己的模型

- 從 Mixamo 下載角色時選 **FBX Binary、T-pose**，再用 Blender 匯出成 glTF Binary（.glb）。勾選 Skinning，Transform 用 +Y Up。
- 至少需要 Hips、Spine、Neck、Head、Left/RightArm、ForeArm、Hand、UpLeg、Leg、Foot。沒有手指骨骼時手指不會動。
- 內建的 `models/mannequin.glb`（男）和 `models/mannequin-female.glb`（女）是用 `npm install && npm run fetch:makehuman && npm run build:glb` 產生的（`tools/build-mannequin-glb.mjs`）。腳本會把 MakeHuman 的 163 根骨骼合併成 52 根 Mixamo 骨骼（權重一起合併），並套用性別、肌肉、體重、理想比例的體型 targets。

## 技術
- 純前端靜態網頁，不需要建置步驟。
- [Three.js](https://threejs.org/) 0.187：3D 繪圖與視角控制。
- [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) PoseLandmarker：姿勢偵測，使用 3D world landmarks 計算每段骨骼的方向，再套到固定比例的人偶上。

檔案結構：
```
index.html          介面
css/style.css       樣式
js/main.js          相機、偵測、介面、姿勢庫
js/mannequin.js     人偶模型、比例預設、姿勢計算、手勢預設
js/editor.js        手動調整姿勢（關節圓圈、扭轉、復原）
js/gltf-mannequin.js 骨架人偶（GLTFLoader 載入、MediaPipe → Mixamo 骨骼對應）
models/mannequin.glb 解剖人偶（男）
models/mannequin-female.glb 解剖人偶（女）
models/mannequin-*-heavy.glb 解剖人偶（肥胖）
tools/build-mannequin-glb.mjs 由 MakeHuman 資料產生人偶 GLB 的腳本
tools/fetch-makehuman.sh 下載 MakeHuman 原始資料（CC0）
```

## 授權與來源

- 解剖人偶的網格、骨架、蒙皮權重和體型 targets 來自 [MakeHuman](https://github.com/makehumancommunity/makehuman)，於 2020 年以 **CC0** 釋出（© Data Collection AB、Joel Palmius、Jonas Hauquier；原始模型 © Manuel Bastioni）。
