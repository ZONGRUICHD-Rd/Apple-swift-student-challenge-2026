# 方向感研究

信心：高＝讀過原文或摘要；中＝摘錄或推論；低＝零星說法。

## 先改這些

1. **讓玩家親手轉動聲音。**頭不動時，聽者親自移動聲源，前後混淆才消失（[Wightman & Kistler 1999](https://pubmed.ncbi.nlm.nih.gov/10335634/)，高）。轉向模式符合，伸手模式不符合（中）。
2. **伸手模式限前方 ±80°**，含滑移；現值會落到背後。
3. **100 ms 是程式目標，不是耳朵聽到的時間。**角度容許要寬，停手前後約 0.2 秒不處罰。
4. **關閉系統空間音訊**，避免處理兩次。
5. **聲音要寬頻、連續重複**；別用低通表示遠。
6. 機器人加測 200 ms 延遲與前後顛倒，否則過關不代表真人會贏。

## 1. 為何聽不準

- 通用 HRTF 左右可靠，但前後線索失真，混淆顯著增加（[Wenzel 1993](https://pubmed.ncbi.nlm.nih.gov/8354753/)，高）。
- 前後混淆：靜態約 28%，可動頭約 7%，真實聲源約 5%（[Wenzel 1999](https://hsi.arc.nasa.gov/publications/Wenzel_1999_system_lantency_virtual_sounds.pdf) 引述前作，中）。
- 真實喇叭下，寬頻噪音誤差約 6–7°；純音較差，2 kHz 附近最差（[Yost & Zhong 2014](https://pubmed.ncbi.nlm.nih.gov/25373973/)，高）。v1 全是純音泛音。
- 去掉 5–10 kHz 會增加前後混淆；誇大頻譜差異無效（[NASA](https://ntrs.nasa.gov/api/citations/19960047531/downloads/19960047531.pdf)，高）。
- 誇大左右線索使正前方更準，但兩側變差並產生偏差（[Shinn-Cunningham 1998](https://www.cmu.edu/dietrich/psychology/shinn/publications/pdfs/1990/1998jasa_shinnadapt1.pdf)，高）。
- 重複播放改善多少：未查到。

## 2. iOS Safari

- WebKit 用固定 HRTF，每 15° 一筆、中間內插，換向淡化約 45 ms（[原始碼](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/platform/audio/HRTFPanner.cpp)，高）。舊爆音問題[已修](https://bugs.webkit.org/show_bug.cgi?id=230950)（中）；iOS 27 錯誤未查到。
- 觸控到出聲：AirPods Pro 2 平均 126 ms，內建喇叭 83 ms（[2022 實測](https://9to5mac.com/2022/11/15/airpods-pro-2-latency-test/)，中）。AirPods 4 未查到。
- 追頭延遲超過 73 ms，短音誤差增加（[Brungart 2006](https://scholar.usuhs.edu/en/publications/effects-of-headtracker-latency-in-virtual-audio-displays/)，中）。推算：每秒轉 100°、延遲 170 ms，會過頭約 17°。
- 靜音模式會關掉 Web Audio；`navigator.audioSession.type="playback"` 可解（[WebKit](https://bugs.webkit.org/show_bug.cgi?id=237322)，高）。
- **雙重處理：**一般立體聲會出現 Spatialize Stereo，按 App 記住設定（[Apple](https://support.apple.com/guide/beats/dev7db73ea55/web)，高）。是否涵蓋 Safari 的 Web Audio，未查到官方說明；先當作會（中）。
- **設定：**播放時開控制中心 → 長按音量 → 空間音訊 → **關閉（Off）**。Fixed 仍會處理，Head Tracked 還會追頭（[Apple](https://support.apple.com/en-us/102469)，高）。Safari、Claude App 各設一次。

## 3. 網頁能用真實轉身嗎

- 能讀**手機**方向：須 HTTPS，點按時呼叫 [`requestPermission()`](https://developer.mozilla.org/en-US/docs/Web/API/DeviceOrientationEvent/requestPermission_static)（高）。
- iframe 另須授權；iOS 26 曾收不到事件，[已修](https://bugs.webkit.org/show_bug.cgi?id=301751)，出貨版本未查到；宜用獨立網頁。
- 未查到網頁能讀 AirPods 動作（中）。

## 4. Swift 版

- [CMHeadphoneMotionManager](https://developer.apple.com/documentation/coremotion/cmheadphonemotionmanager)：給姿態，供判斷靜止與朝向；需 `NSMotionUsageDescription`。
- [AVAudioEnvironmentNode](https://developer.apple.com/documentation/avfaudio/avaudioenvironmentnode/islistenerheadtrackingenabled)：系統自動讓聲場追頭；需 head-pose 權限。
- [PHASE](https://developer.apple.com/documentation/phase/phaselistener/automaticheadtrackingflags)：也能追頭，另有遮蔽與幾何；此案過重（判斷）。
- 建議前兩者並用，但別再手動旋轉一次。加 [`AVGameBypassSystemSpatialAudio`](https://developer.apple.com/documentation/bundleresources/information-property-list/avgamebypasssystemspatialaudio)，防止系統再加空間音訊（高）。
- 模擬器：Apple 耳機動作範例[須用實機](https://developer.apple.com/documentation/coremotion/getting-motion-activity-data-from-headphones)（高）；自動追頭未查到。
- CI／TestFlight：App ID 開 Head Pose，重做描述檔；[限付費帳號](https://developer.apple.com/help/account/reference/supported-capabilities-ios/)（高）。
- iOS 27 新變更、評審是否用實機：未查到。觸控須能獨立完成。

## 5. 前例

- Papa Sangre：轉盤定方向，拇指踏步（[評論](https://www.gamezebo.com/reviews/papa-sangre-review/)，中）。
- BlindSide：身體轉向；被批評常靠試錯（[評論](http://www.148apps.com/reviews/blindside-review/)，中）。
- Audio Defence：預設轉身；滑動令人迷失、甚至不適，前後難辨（[評論](https://www.gamezebo.com/reviews/audio-defence-zombie-arena-review-a-whole-new-meaning-to-ear-defenders/)，高）。
- A Blind Legend：滑動；僅見[零星抱怨](https://forum.audiogames.net/post/462043/)（低）。

**最合適（判斷）：**轉到聲音居中，再停住。最終用真頭轉動，手指備援。

## 紅隊（推測）

| 轉向模式會敗在 | 便宜修法 |
|---|---|
| 拖動方向與直覺相反 | 連兩人第一下拖反，就改 `dragSign` |
| 延遲造成過頭、頭暈 | `degPerWidth` 240 降到 160 |
| 不知要放手再按 | 到手邊時換音色；久按也算抓 |

| 伸手模式會敗在 | 便宜修法 |
|---|---|
| 不懂「上方＝前面」 | 先示範左、前、右 |
| 前後聽反，伸錯被罰 | 限前方；伸錯不逃 |
| 想不到往中央拉 | 停穩 1 秒自動入手 |

## 每人 10 分鐘試玩

1. **0–2 分：**關空間音訊。左、前、右、後隨機各播兩次，請他指。左右錯超過一次，先查設備。
2. **2–5 分：**第一種，最多三局、每局 60 秒。只說：「黑暗裡有個聲音，找到它，接住它。」先遮住操作提示。
3. **5–8 分：**第二種，說同一句。
4. **8–10 分：**問怎麼讓它靠近、想再玩哪個、有無不適。

**記錄：**抓住局數與秒數、第一下方向對錯、第 10 秒所指方位、不適。

**順序：**甲先轉向，乙先伸手，丙先玩目前較差者。第二種受惠於學習，優先比各人第一種。

**決定：**
- 至少 2 人抓住，並說得出「朝向它、慢下來」，才合格。
- 都合格，選指向較準者；平手選轉向，因可換成真頭。
- 2 人不適，或關掉聲音也能贏，淘汰。
- 都不合格，改試真實轉身。

三人只能找出大問題。
