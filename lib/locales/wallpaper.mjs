const PACK_LANGUAGES = ['fr', 'ja', 'ko', 'de', 'es', 'ru', 'vi', 'pt-BR', 'tr', 'th'];

export const WALLPAPER_MESSAGES = Object.freeze({
  'zh-CN': Object.freeze({
    title: '壁纸引擎',
    studioTitle: '壁纸引擎工作室',
    enable: '启用壁纸引擎',
    enableDesc: '支持本地图片、动态 GIF 与视频（MP4 / WebM / MOV）作为动态背景，支持竖屏智能双屏与三屏同播。',
    importFiles: '导入壁纸',
    openStudio: '打开壁纸工作室',
    openFolder: '打开壁纸目录',
    play: '播放',
    pause: '暂停',
    swapPrevious: '切回上一张',
    previous: '上一张',
    next: '下一张',
    shuffle: '随机切换',
    layoutMode: '布局模式',
    layoutAuto: '自动适配',
    layoutCover: '铺满裁剪',
    layoutContain: '完整适应',
    layoutBlurWings: '柔光侧翼',
    layoutTileX: '横向平铺',
    layoutDiptychSync: '双屏同播',
    layoutTriptychSync: '三屏同播',
    triptychSlots: '三屏槽位（左 / 中 / 右）',
    slotLeft: '左屏',
    slotCenter: '中屏',
    slotRight: '右屏',
    swapLC: '左↔中',
    swapCR: '中↔右',
    swapLR: '左↔右',
    rotateSlots: '轮换三屏',
    fillFromActive: '三屏同步当前',
    setLeft: '设左',
    setCenter: '设中',
    setRight: '设右',
    editingSlot: '编辑中',
    randomThree: '随机三屏',
    triptychTip: '点选上方「左/中/右屏」后直接点下方壁纸即可替换，或用下拉框 / 卡片「设左/设中/设右」一键指定',
    libraryTab: '壁纸库',
    historyTab: '历史记录',
    emptyLibrary: '还没有导入壁纸，点击或拖拽图片、GIF、MP4/WebM/MOV 到此处即可开始。',
    emptyHistory: '暂无切换历史记录。',
    clearHistory: '清空历史',
    moveLeft: '前移',
    moveRight: '后移',
    pin: '收藏置顶',
    unpin: '取消置顶',
    rename: '重命名',
    delete: '删除托管副本',
    activeBadge: '当前使用',
    portraitBadge: '竖屏',
    landscapeBadge: '横屏',
    squareBadge: '方形',
    dimOpacity: '遮罩暗度',
    blurPx: '背景模糊',
    playbackRate: '播放倍速',
    volume: '视频音量',
    mute: '静音',
    unmute: '取消静音',
    muted: '已静音',
    addToList: '+ 列表',
    inList: '✓ 在列表',
    pinShort: '☆ 收藏',
    pinnedShort: '★ 已收藏',
    addActiveToPlaylist: '+ 加入当前壁纸',
    saveAsNew: '另存新列表',
    fitPosition: '对齐位置',
    fitCenter: '居中',
    fitTop: '顶部',
    fitBottom: '底部',
    glassShell: '毛玻璃透视界面',
    triptychEconomy: '多屏性能策略',
    economyAuto: '自动（同步播放）',
    economySmooth: '流畅（高帧同步）',
    economyLow: '单屏播放（省电）',
    pauseOnBlur: '窗口失焦时暂停',
    pauseOnHidden: '窗口隐藏时暂停',
    respectReducedMotion: '遵循系统减少动态效果',
    autoRotate: '自动切图',
    autoRotateInterval: '切换间隔',
    autoRotateOrder: '切换顺序',
    orderSequential: '顺序切换',
    orderRandom: '随机切换',
    autoRotatePinnedOnly: '仅轮播收藏',
    statusReady: '运行中',
    statusLoading: '加载中',
    statusPaused: '已暂停',
    statusError: '解码受限（已保留可用背景）',
    statusDisabled: '未启用',
    privacyNote: '导入的媒体仅保存在本机插件目录，不会上传或提交；删除操作仅移除托管副本，不触碰原始文件。',
    dropHint: '拖拽图片 / GIF / 视频到此处导入',
    modeWallpaper: '壁纸引擎',
    modeWeb: '网页播放模式',
    webUrlPlaceholder: '输入 B站 / YouTube / 视频或动态网页网址...',
    webPlay: '播放网页',
    webInteract: '原地全屏操控',
    webReload: '刷新',
    webBookmark: '收藏网址',
    webSmartEmbed: '智能转嵌播放器（自动适配 B站 / YouTube）',
    webMuted: '网页静音（支持的播放器）',
    webBookmarks: '收藏网页书签',
    webHistory: '最近访问网址',
    hotkeysTitle: '热键设置',
    hotkeysHint: '点击输入框后按下组合键即可录制（必须包含 Ctrl、Shift 或 Alt，如 Alt+0、Shift+Ctrl+B）。红色边框表示无效或冲突。',
    hotkeysReset: '恢复默认热键',
    hotkeyUnbound: '未绑定',
    hotkeyInvalid: '无效组合：请使用 Ctrl、Shift 或 Alt 加一个按键。',
    hotkeyConflict: '此热键已分配给'
  }),
  'zh-TW': Object.freeze({
    title: '桌布引擎',
    studioTitle: '桌布引擎工作室',
    enable: '啟用桌布引擎',
    enableDesc: '支援本機圖片、動態 GIF 與影片（MP4 / WebM / MOV）作為動態背景，支援直式智慧雙屏與三屏同播。',
    importFiles: '匯入桌布',
    openStudio: '開啟桌布工作室',
    openFolder: '開啟桌布目錄',
    play: '播放',
    pause: '暫停',
    swapPrevious: '切回上一張',
    previous: '上一張',
    next: '下一張',
    shuffle: '隨機切換',
    layoutMode: '版面模式',
    layoutAuto: '自動適配',
    layoutCover: '滿版裁切',
    layoutContain: '完整適應',
    layoutBlurWings: '柔光側翼',
    layoutTileX: '橫向平鋪',
    layoutDiptychSync: '雙屏同播',
    layoutTriptychSync: '三屏同播',
    triptychSlots: '三屏槽位（左 / 中 / 右）',
    slotLeft: '左屏',
    slotCenter: '中屏',
    slotRight: '右屏',
    swapLC: '左↔中',
    swapCR: '中↔右',
    swapLR: '左↔右',
    rotateSlots: '輪換三屏',
    fillFromActive: '三屏同步目前',
    setLeft: '設左',
    setCenter: '設中',
    setRight: '設右',
    editingSlot: '編輯中',
    randomThree: '隨機三屏',
    triptychTip: '點選上方「左/中/右屏」後直接點下方桌布即可替換，或用下拉框 / 卡片「設左/設中/設右」一鍵指定',
    libraryTab: '桌布庫',
    historyTab: '歷史紀錄',
    emptyLibrary: '尚未匯入桌布，點擊或拖曳圖片、GIF、MP4/WebM/MOV 到此處即可開始。',
    emptyHistory: '尚無切換歷史紀錄。',
    clearHistory: '清除歷史',
    moveLeft: '前移',
    moveRight: '後移',
    pin: '收藏置頂',
    unpin: '取消置頂',
    rename: '重新命名',
    delete: '刪除託管副本',
    activeBadge: '目前使用',
    portraitBadge: '直式',
    landscapeBadge: '橫式',
    squareBadge: '方形',
    dimOpacity: '遮罩暗度',
    blurPx: '背景模糊',
    playbackRate: '播放倍速',
    volume: '影片音量',
    mute: '靜音',
    unmute: '取消靜音',
    muted: '已靜音',
    addToList: '+ 列表',
    inList: '✓ 在列表',
    pinShort: '☆ 收藏',
    pinnedShort: '★ 已收藏',
    addActiveToPlaylist: '+ 加入目前桌布',
    saveAsNew: '另存新列表',
    fitPosition: '對齊位置',
    fitCenter: '置中',
    fitTop: '頂部',
    fitBottom: '底部',
    glassShell: '毛玻璃透視介面',
    triptychEconomy: '多屏效能策略',
    economyAuto: '自動（同步播放）',
    economySmooth: '流暢（高幀同步）',
    economyLow: '單屏播放（省電）',
    pauseOnBlur: '視窗失焦時暫停',
    pauseOnHidden: '視窗隱藏時暫停',
    respectReducedMotion: '遵循系統減少動態效果',
    autoRotate: '自動切圖',
    autoRotateInterval: '切換間隔',
    autoRotateOrder: '切換順序',
    orderSequential: '順序切換',
    orderRandom: '隨機切換',
    autoRotatePinnedOnly: '僅輪播收藏',
    statusReady: '執行中',
    statusLoading: '載入中',
    statusPaused: '已暫停',
    statusError: '解碼受限（已保留可用背景）',
    statusDisabled: '未啟用',
    privacyNote: '匯入的媒體僅儲存在本機外掛目錄，不會上傳或提交；刪除操作僅移除託管副本，不影響原始檔案。',
    dropHint: '拖曳圖片 / GIF / 影片到此處匯入',
    modeWallpaper: '桌布引擎',
    modeWeb: '網頁播放模式',
    webUrlPlaceholder: '輸入 B站 / YouTube / 影片或動態網頁網址...',
    webPlay: '播放網頁',
    webInteract: '原地全螢幕操控',
    webReload: '重新整理',
    webBookmark: '收藏網址',
    webSmartEmbed: '智慧轉嵌播放器（自動適配 B站 / YouTube）',
    webMuted: '網頁靜音（支援的播放器）',
    webBookmarks: '收藏網頁書籤',
    webHistory: '最近造訪網址',
    hotkeysTitle: '熱鍵設定',
    hotkeysHint: '點擊輸入框後按下組合鍵即可錄製（必須包含 Ctrl、Shift 或 Alt，如 Alt+0、Shift+Ctrl+B）。紅色邊框表示無效或衝突。',
    hotkeysReset: '恢復預設熱鍵',
    hotkeyUnbound: '未綁定',
    hotkeyInvalid: '無效組合：請使用 Ctrl、Shift 或 Alt 加一個按鍵。',
    hotkeyConflict: '此熱鍵已分配給'
  }),
  en: Object.freeze({
    title: 'Wallpaper Engine',
    studioTitle: 'Wallpaper Engine Studio',
    enable: 'Enable Wallpaper Engine',
    enableDesc: 'Use local images, animated GIFs, and videos (MP4 / WebM / MOV) as live backdrops with smart portrait 2-panel and 3-panel sync layouts.',
    importFiles: 'Import Wallpapers',
    openStudio: 'Open Wallpaper Studio',
    openFolder: 'Open Folder',
    play: 'Play',
    pause: 'Pause',
    swapPrevious: 'Swap Previous',
    previous: 'Previous',
    next: 'Next',
    shuffle: 'Shuffle',
    layoutMode: 'Layout Mode',
    layoutAuto: 'Auto',
    layoutCover: 'Cover',
    layoutContain: 'Contain',
    layoutBlurWings: 'Blur Wings',
    layoutTileX: 'Horizontal Tile',
    layoutDiptychSync: '2-Panel Sync',
    layoutTriptychSync: '3-Panel Sync',
    triptychSlots: '3-Panel Slots (Left / Center / Right)',
    slotLeft: 'Left',
    slotCenter: 'Center',
    slotRight: 'Right',
    swapLC: 'L↔C',
    swapCR: 'C↔R',
    swapLR: 'L↔R',
    rotateSlots: 'Rotate',
    fillFromActive: 'Fill All from Active',
    setLeft: 'Set L',
    setCenter: 'Set C',
    setRight: 'Set R',
    editingSlot: 'Editing',
    randomThree: 'Random 3',
    triptychTip: 'Click Left/Center/Right above then click any wallpaper below, or use the dropdown / L/C/R buttons',
    libraryTab: 'Library',
    historyTab: 'History',
    emptyLibrary: 'No wallpapers imported yet. Click or drop images, GIFs, or MP4/WebM/MOV videos here.',
    emptyHistory: 'No selection history yet.',
    clearHistory: 'Clear History',
    moveLeft: 'Move Left',
    moveRight: 'Move Right',
    pin: 'Pin',
    unpin: 'Unpin',
    rename: 'Rename',
    delete: 'Delete Managed Copy',
    activeBadge: 'Active',
    portraitBadge: 'Portrait',
    landscapeBadge: 'Landscape',
    squareBadge: 'Square',
    dimOpacity: 'Dimming',
    blurPx: 'Blur',
    playbackRate: 'Playback Speed',
    volume: 'Volume',
    mute: 'Mute',
    unmute: 'Unmute',
    muted: 'Muted',
    addToList: '+ List',
    inList: '✓ In list',
    pinShort: '☆ Pin',
    pinnedShort: '★ Pinned',
    addActiveToPlaylist: '+ Add active',
    saveAsNew: 'Save as new',
    fitPosition: 'Alignment',
    fitCenter: 'Center',
    fitTop: 'Top',
    fitBottom: 'Bottom',
    glassShell: 'Frosted Glass Shell',
    triptychEconomy: 'Multi-Panel Performance',
    economyAuto: 'Auto (All live)',
    economySmooth: 'Smooth (High FPS)',
    economyLow: 'Single Live (Power Saver)',
    pauseOnBlur: 'Pause when window blurs',
    pauseOnHidden: 'Pause when hidden',
    respectReducedMotion: 'Respect reduced motion',
    autoRotate: 'Auto-rotate',
    autoRotateInterval: 'Rotate interval',
    autoRotateOrder: 'Rotate order',
    orderSequential: 'Sequential',
    orderRandom: 'Random order',
    autoRotatePinnedOnly: 'Pinned only',
    statusReady: 'Active',
    statusLoading: 'Loading',
    statusPaused: 'Paused',
    statusError: 'Playback limited (fallback kept)',
    statusDisabled: 'Disabled',
    privacyNote: 'Imported media stays in your local plugin directory only; deleting removes only the managed copy and never touches original files.',
    dropHint: 'Drop images, GIFs, or videos here to import',
    modeWallpaper: 'Wallpaper Engine',
    modeWeb: 'Web Playback Mode',
    webUrlPlaceholder: 'Enter a Bilibili, YouTube, video, or live website URL...',
    webPlay: 'Play Web Page',
    webInteract: 'Interact In-Place',
    webReload: 'Reload',
    webBookmark: 'Bookmark URL',
    webSmartEmbed: 'Smart Embed Player (Bilibili / YouTube)',
    webMuted: 'Mute Supported Web Players',
    webBookmarks: 'Bookmarked Pages',
    webHistory: 'Recently Visited',
    hotkeysTitle: 'Hotkeys',
    hotkeysHint: 'Focus a field, then press a shortcut with Ctrl, Shift or Alt (for example Alt+0 or Ctrl+Shift+B). A red border marks an invalid or conflicting shortcut.',
    hotkeysReset: 'Restore Default Hotkeys',
    hotkeyUnbound: 'Unbound',
    hotkeyInvalid: 'Invalid combination: use Ctrl, Shift or Alt with a key.',
    hotkeyConflict: 'Already assigned to'
  })
});

// Columns: key | fr | ja | ko | de | es | ru | vi | pt-BR | tr | th
const uiRows = `
Wallpaper Engine|Moteur de fonds d’écran|壁紙エンジン|배경화면 엔진|Wallpaper Engine|Motor de fondos|Движок обоев|Công cụ hình nền|Motor de papéis de parede|Duvar Kağıdı Motoru|เอนจินวอลเปเปอร์
Enable Wallpaper Engine|Activer le moteur de fonds d’écran|壁紙エンジンを有効にする|배경화면 엔진 켜기|Wallpaper Engine aktivieren|Activar motor de fondos|Включить движок обоев|Bật công cụ hình nền|Ativar motor de papéis de parede|Duvar Kağıdı Motorunu Etkinleştir|เปิดใช้เอนจินวอลเปเปอร์
Open Wallpaper Studio|Ouvrir le studio de fonds d’écran|壁紙スタジオを開く|배경화면 스튜디오 열기|Wallpaper Studio öffnen|Abrir estudio de fondos|Открыть студию обоев|Mở studio hình nền|Abrir estúdio de papéis de parede|Duvar Kağıdı Stüdyosunu Aç|เปิดสตูดิโอวอลเปเปอร์
Import Wallpapers|Importer des fonds d’écran|壁紙をインポート|배경화면 가져오기|Hintergründe importieren|Importar fondos|Импортировать обои|Nhập hình nền|Importar papéis de parede|Duvar Kağıdı İçe Aktar|นำเข้าวอลเปเปอร์
Swap Previous|Revenir au précédent|前の壁紙に戻す|이전 배경화면으로 전환|Zum vorherigen wechseln|Volver al anterior|Вернуть предыдущие|Quay lại hình trước|Voltar ao anterior|Öncekine Dön|สลับกลับภาพก่อนหน้า
3-Panel Sync|Synchronisation 3 panneaux|3画面同期|3분할 동기화|3-Panel-Sync|Sincronización de 3 paneles|3 панели синхронно|Đồng bộ 3 khung|Sincronizar 3 painéis|3 Panel Eşzamanlı|ซิงก์ 3 จอ
3-Panel Mix|Mix 3 panneaux|3画面ミックス|3분할 믹스|3-Panel-Mix|Mezcla de 3 paneles|Микс из 3 панелей|Kết hợp 3 khung|Misturar 3 painéis|3 Panel Karışık|ผสม 3 จอ
Frosted Glass Shell|Interface verre dépoli|すりガラスUI|반투명 유리 UI|Milchglas-Oberfläche|Interfaz de vidrio esmerilado|Матовое стекло интерфейса|Giao diện kính mờ|Interface vidro fosco|Buzlu Cam Arayüzü|อินเทอร์เฟซกระจกฝ้า
Cover|Remplir|カバー|채우기|Ausfüllen|Cubrir|Заполнение|Lấp đầy|Preencher|Kapla|เต็มพื้นที่
Contain|Contenir|全体を表示|맞춤|Einpassen|Ajustar|Вписать|Vừa khung|Conter|Sığdır|พอดีกรอบ
Blur Wings|Ailes floutées|ぼかしサイド|블러 사이드|Unscharfe Seiten|Laterales difuminados|Размытые края|Cánh làm mờ|Bordas desfocadas|Bulanık Kanatlar|ปีกเบลอ
Tile X|Mosaïque horizontale|横方向タイル|가로 타일|Horizontal kacheln|Mosaico horizontal|Плитка по горизонтали|Lặp ngang|Lado a lado|Yatay Döşe|เรียงแนวนอน
Center|Centre|中央|가운데|Mitte|Centro|По центру|Giữa|Centro|Orta|กึ่งกลาง
Top|Haut|上|위쪽|Oben|Arriba|Сверху|Trên|Topo|Üst|บน
Bottom|Bas|下|아래쪽|Unten|Abajo|Снизу|Dưới|Inferior|Alt|ล่าง
Auto (All 3 live)|Auto (3 panneaux en direct)|自動（3画面すべて再生）|자동 (3분할 모두 재생)|Auto (alle 3 live)|Auto (los 3 en vivo)|Авто (все 3 живые)|Tự động (cả 3 khung chạy)|Auto (todos os 3 ativos)|Otomatik (3 panel canlı)|อัตโนมัติ (เล่นครบทั้ง 3 จอ)
Smooth (High FPS)|Fluide (FPS élevé)|滑らか（高FPS同期）|부드럽게 (높은 FPS)|Flüssig (hohe FPS)|Fluido (FPS altos)|Плавно (высокий FPS)|Mượt (FPS cao)|Suave (FPS alto)|Akıcı (Yüksek FPS)|ลื่นไหล (FPS สูง)
Center Only (Power Saver)|Centre uniquement (économie)|中央のみ再生（省電力）|중앙만 재생 (절전)|Nur Mitte (Energiesparen)|Solo centro (ahorro)|Только центр (энергосбережение)|Chỉ khung giữa (tiết kiệm)|Apenas centro (economia)|Yalnızca Orta (Güç Tasarrufu)|เล่นเฉพาะจอกลาง (ประหยัดพลังงาน)
Editing|Édition|編集中|편집 중|In Bearbeitung|Editando|Выбрано|Đang chọn|Editando|Düzenleniyor|กำลังแก้ไข
Random 3|3 aléatoires|ランダム3画面|랜덤 3분할|3 zufällig|3 aleatorios|Случайные 3|Ngẫu nhiên 3 khung|3 aleatórios|Rastgele 3|สุ่ม 3 จอ
Assign to|Assigner à|割り当て先|지정 대상|Zuweisen an|Asignar a|Назначить на|Gán cho|Atribuir a|Şuraya ata|กำหนดให้
Click Left/Center/Right above then click any wallpaper below, or use the dropdown / L/C/R buttons|Cliquez sur Gauche/Centre/Droite ci-dessus puis sur un fond d’écran ci-dessous, ou utilisez le menu déroulant / les boutons G/C/D|上の左/中/右を選んで下の壁紙をクリックして切替、またはドロップダウン / 左/中/右ボタンで指定できます|위에서 좌/중/우 화면을 선택한 뒤 아래 배경화면을 클릭하거나 드롭다운 / 좌/중/우 버튼으로 지정하세요|Klicke oben auf Links/Mitte/Rechts und dann unten auf einen Hintergrund, oder nutze das Auswahlmenü / die Tasten L/M/R|Haz clic en Izquierda/Centro/Derecha arriba y luego en cualquier fondo abajo, o usa el desplegable / los botones I/C/D|Выберите Слева/Центр/Справа выше и нажмите на обои ниже, либо используйте список / кнопки Л/Ц/П|Nhấn Trái/Giữa/Phải ở trên rồi chọn hình nền bên dưới, hoặc dùng danh sách thả xuống / nút T/G/P|Clique em Esquerda/Centro/Direita acima e depois em qualquer papel de parede abaixo, ou use a lista / botões E/C/D|Yukarıdan Sol/Orta/Sağ seçip aşağıdaki bir duvar kağıdına tıklayın veya açılır listeyi / Sol/Orta/Sağ düğmelerini kullanın|คลิก ซ้าย/กลาง/ขวา ด้านบนแล้วคลิกวอลเปเปอร์ด้านล่าง หรือใช้รายการเลือก / ปุ่ม ซ/ก/ข
Auto-rotate|Rotation auto|自動切替|자동 전환|Auto-Wechsel|Rotación automática|Автосмена|Tự động đổi|Alternância automática|Otomatik değiştir|สลับภาพอัตโนมัติ
Rotate interval|Intervalle de rotation|切替間隔|전환 간격|Wechselintervall|Intervalo de rotación|Интервал смены|Khoảng thời gian đổi|Intervalo de alternância|Değiştirme aralığı|ช่วงเวลาสลับ
Rotate order|Ordre de rotation|切替順|전환 순서|Wechselreihenfolge|Orden de rotación|Порядок смены|Thứ tự đổi|Ordem de alternância|Değiştirme sırası|ลำดับการสลับ
Sequential|Séquentiel|順番に切替|순차 전환|Der Reihe nach|Secuencial|По порядку|Tuần tự|Sequencial|Sıralı|ตามลำดับ
Random order|Aléatoire|ランダム切替|무작위 전환|Zufällig|Aleatorio|Случайно|Ngẫu nhiên|Aleatório|Rastgele|สุ่ม
Pinned only|Épinglés uniquement|お気に入りのみ|고정 항목만|Nur angeheftete|Solo fijados|Только закреплённые|Chỉ mục đã ghim|Somente fixados|Yalnızca sabitlenenler|เฉพาะที่ปักหมุด
30 sec|30 s|30 秒|30초|30 Sek.|30 s|30 сек|30 giây|30 seg|30 sn|30 วินาที
1 min|1 min|1 分|1분|1 Min.|1 min|1 мин|1 phút|1 min|1 dk|1 นาที
3 min|3 min|3 分|3분|3 Min.|3 min|3 мин|3 phút|3 min|3 dk|3 นาที
5 min|5 min|5 分|5분|5 Min.|5 min|5 мин|5 phút|5 min|5 dk|5 นาที
10 min|10 min|10 分|10분|10 Min.|10 min|10 мин|10 phút|10 min|10 dk|10 นาที
30 min|30 min|30 分|30분|30 Min.|30 min|30 мин|30 phút|30 min|30 dk|30 นาที
1 hour|1 h|1 時間|1시간|1 Std.|1 h|1 час|1 giờ|1 hora|1 saat|1 ชั่วโมง
Selecting…|Sélection…|選択中…|선택 중…|Auswahl…|Seleccionando…|Выбор…|Đang chọn…|Selecionando…|Seçiliyor…|กำลังเลือก…
+ Link Local Files (Zero-Copy)|+ Lier des fichiers locaux (sans copie)|+ ローカルファイルを追加（コピーなし）|+ 로컬 파일 연결 (무복사)|+ Lokale Dateien verknüpfen (ohne Kopie)|+ Vincular archivos locales (sin copia)|+ Привязать локальные файлы (без копирования)|+ Liên kết tệp cục bộ (không sao chép)|+ Vincular arquivos locais (sem cópia)|+ Yerel Dosya Bağla (Kopyasız)|+ เชื่อมต่อไฟล์ในเครื่อง (ไม่คัดลอก)
Copy Import|Importer par copie|コピーインポート|복사 가져오기|Kopier-Import|Importar copia|Копировать|Nhập bản sao|Importar cópia|Kopyalayarak İçe Aktar|นำเข้าแบบคัดลอก
🎬 Controls (Ctrl+Alt)|🎬 Contrôles (Ctrl+Alt)|🎬 操作バー (Ctrl+Alt)|🎬 재생 바 (Ctrl+Alt)|🎬 Steuerung (Ctrl+Alt)|🎬 Controles (Ctrl+Alt)|🎬 Панель (Ctrl+Alt)|🎬 Thanh điều khiển (Ctrl+Alt)|🎬 Controles (Ctrl+Alt)|🎬 Kontroller (Ctrl+Alt)|🎬 แถบควบคุม (Ctrl+Alt)
Linked|Lien direct|直リンク|직접 연결|Verknüpft|Enlazado|Ссылка|Liên kết|Vinculado|Bağlı|ลิงก์ตรง
Missing|Fichier manquant|ファイルなし|파일 없음|Fehlt|Falta archivo|Файл не найден|Thiếu tệp|Ausente|Eksik|ไม่พบไฟล์
Dismiss|Fermer|閉じる|닫기|Schließen|Cerrar|Закрыть|Đóng|Fechar|Kapat|ปิด
Failed to link local files|Échec de la liaison des fichiers locaux|ローカルファイルの追加に失敗しました|로컬 파일 연결에 실패했습니다|Lokale Dateien konnten nicht verknüpft werden|Error al vincular archivos locales|Не удалось привязать локальные файлы|Không thể liên kết tệp cục bộ|Falha ao vincular arquivos locais|Yerel dosyalar bağlanamadı|ไม่สามารถเชื่อมต่อไฟล์ในเครื่องได้
Large files require the local stream server; please reopen Wallpaper Engine or refresh|Les fichiers volumineux nécessitent le serveur de flux local ; rouvrez le moteur de fonds d’écran ou actualisez|大容量ファイルにはローカル配信サーバーが必要です。壁紙エンジンを開き直すか更新してください|대용량 파일에는 로컬 스트림 서버가 필요합니다. 배경화면 엔진을 다시 열거나 새로고침하세요|Große Dateien erfordern den lokalen Stream-Server; öffne Wallpaper Engine erneut oder aktualisiere|Los archivos grandes requieren el servidor de flujo local; vuelve a abrir el motor de fondos o actualiza|Для больших файлов требуется локальный потоковый сервер; откройте движок обоев заново или обновите|Tệp dung lượng lớn cần máy chủ phát cục bộ; hãy mở lại Công cụ hình nền hoặc làm mới|Arquivos grandes exigem o servidor de streaming local; reabra o motor de papéis de parede ou atualize|Büyük dosyalar yerel akış sunucusu gerektirir; Duvar Kağıdı Motorunu yeniden açın veya yenileyin|ไฟล์ขนาดใหญ่ต้องใช้เซิร์ฟเวอร์สตรีมในเครื่อง กรุณาเปิดเอนจินวอลเปเปอร์ใหม่หรือรีเฟรช
Supports zero-copy local file links (unlimited size; removing only deletes the list entry and never touches original files). Hold Ctrl+Alt anytime to open the bottom video bar (seek / skip / volume / peek).|Prend en charge les liens locaux sans copie (taille illimitée ; la suppression retire uniquement l’entrée de la liste sans toucher aux originaux). Maintenez Ctrl+Alt pour ouvrir la barre vidéo en bas (recherche / saut / volume / aperçu).|コピーなしのローカル直リンクに対応（サイズ無制限、削除してもリストから外すだけで元ファイルには触れません）。Ctrl+Alt 長押しで下部の動画バーを表示（シーク / 早送り / 音量 / 透過表示）。|무복사 로컬 파일 연결 지원 (용량 무제한, 삭제 시 목록에서만 제거되며 원본 파일은 건드리지 않습니다). Ctrl+Alt 를 누르면 하단 영상 컨트롤 바가 열립니다 (탐색 / 건너뛰기 / 음량 / 투시).|Unterstützt kopiefreie lokale Dateiverknüpfungen (ohne Größenlimit; Entfernen löscht nur den Eintrag und berührt keine Originaldateien). Halte jederzeit Ctrl+Alt gedrückt für die Video-Leiste unten (Spulen / Sprung / Lautstärke / Durchblick).|Admite enlaces locales sin copia (tamaño ilimitado; eliminar solo quita la entrada y nunca toca los originales). Mantén Ctrl+Alt para abrir la barra de vídeo inferior (buscar / avanzar / volumen / vista previa).|Поддерживаются прямые ссылки на локальные файлы без копирования (без лимита размера; удаление убирает только запись из списка и не трогает исходник). Удерживайте Ctrl+Alt для нижней панели видео (перемотка / громкость / просмотр).|Hỗ trợ liên kết tệp cục bộ không sao chép (không giới hạn dung lượng; xóa chỉ gỡ khỏi danh sách và không chạm tới tệp gốc). Giữ Ctrl+Alt bất kỳ lúc nào để mở thanh video phía dưới (tua / nhảy / âm lượng / nhìn xuyên).|Suporta links locais sem cópia (tamanho ilimitado; remover apaga apenas o item da lista e nunca altera o arquivo original). Segure Ctrl+Alt a qualquer momento para abrir a barra de vídeo inferior (avançar / volume / espiar).|Kopyasız yerel dosya bağlantılarını destekler (boyut sınırı yok; kaldırmak yalnızca liste kaydını siler, orijinal dosyalara dokunmaz). Alt video çubuğunu açmak için istediğiniz zaman Ctrl+Alt tuşlarına basılı tutun (sar / atla / ses / göz at).|รองรับการเชื่อมไฟล์ในเครื่องแบบไม่คัดลอก (ไม่จำกัดขนาด การลบจะลบเฉพาะรายการโดยไม่แตะไฟล์ต้นฉบับ) กด Ctrl+Alt ค้างไว้เพื่อเปิดแถบควบคุมวิดีโอด้านล่าง (เลื่อนเวลา / ข้าม / ระดับเสียง / มองทะลุ)
Auto (Playlist first)|Auto (liste d’abord)|自動（プレイリスト優先）|자동 (재생목록 우선)|Auto (Playlist zuerst)|Auto (lista primero)|Авто (сначала плейлист)|Tự động (ưu tiên danh sách)|Auto (lista primeiro)|Otomatik (önce oynatma listesi)|อัตโนมัติ (เพลย์ลิสต์ก่อน)
Active playlist only|Liste active uniquement|現在のプレイリストのみ|현재 재생목록만|Nur aktive Playlist|Solo lista activa|Только активный плейлист|Chỉ danh sách hiện tại|Apenas lista ativa|Yalnızca etkin liste|เฉพาะเพลย์ลิสต์ปัจจุบัน
Entire library|Toute la bibliothèque|ライブラリ全体|전체 라이브러리|Gesamte Bibliothek|Toda la biblioteca|Вся библиотека|Toàn bộ thư viện|Toda a biblioteca|Tüm kitaplık|ทั้งคลังภาพ
Rotate scope|Portée de rotation|切替対象|전환 범위|Wechselbereich|Alcance de rotación|Область смены|Phạm vi đổi|Escopo de alternância|Değiştirme kapsamı|ขอบเขตการสลับ
Working…|Traitement…|処理中…|처리 중…|Wird ausgeführt…|Procesando…|Выполнение…|Đang xử lý…|Processando…|İşleniyor…|กำลังดำเนินการ…
Sync Steam WE|Sync Steam WE|Steam WE を同期|Steam WE 동기화|Steam WE synchronisieren|Sincronizar Steam WE|Синхронизация Steam WE|Đồng bộ Steam WE|Sincronizar Steam WE|Steam WE Eşitle|ซิงก์ Steam WE
Failed to sync Steam Wallpaper Engine|Échec de la synchronisation Steam Wallpaper Engine|Steam Wallpaper Engine の同期に失敗しました|Steam Wallpaper Engine 동기화에 실패했습니다|Synchronisierung mit Steam Wallpaper Engine fehlgeschlagen|Error al sincronizar Steam Wallpaper Engine|Не удалось синхронизировать Steam Wallpaper Engine|Không thể đồng bộ Steam Wallpaper Engine|Falha ao sincronizar o Steam Wallpaper Engine|Steam Wallpaper Engine eşitlenemedi|ซิงก์ Steam Wallpaper Engine ไม่สำเร็จ
Search title or filename...|Rechercher un titre ou fichier...|タイトルやファイル名を検索...|제목 또는 파일명 검색...|Titel oder Dateiname suchen...|Buscar título o archivo...|Поиск по названию или файлу...|Tìm theo tiêu đề hoặc tên tệp...|Buscar título ou arquivo...|Başlık veya dosya adı ara...|ค้นหาชื่อหรือชื่อไฟล์...
Search wallpapers|Rechercher des fonds d’écran|壁紙を検索|배경화면 검색|Hintergründe suchen|Buscar fondos|Поиск обоев|Tìm kiếm hình nền|Buscar papéis de parede|Duvar kağıtlarını ara|ค้นหาวอลเปเปอร์
Clear search|Effacer la recherche|検索をクリア|검색 지우기|Suche leeren|Borrar búsqueda|Очистить поиск|Xóa tìm kiếm|Limpar busca|Aramayı temizle|ล้างการค้นหา
Filter|Filtrer|絞り込み|필터|Filter|Filtro|Фильтр|Bộ lọc|Filtro|Filtre|ตัวกรอง
All|Tous|すべて|전체|Alle|Todos|Все|Tất cả|Todos|Tümü|ทั้งหมด
Video|Vidéo|動画|동영상|Video|Vídeo|Видео|Video|Vídeo|Video|วิดีโอ
Image/GIF|Image/GIF|画像/GIF|이미지/GIF|Bild/GIF|Imagen/GIF|Фото/GIF|Ảnh/GIF|Imagem/GIF|Görsel/GIF|รูปภาพ/GIF
Pinned ★|Épinglés ★|お気に入り ★|고정 ★|Angeheftet ★|Fijados ★|Избранное ★|Đã ghim ★|Fixados ★|Sabitlenen ★|ปักหมุด ★
In playlist|Dans la liste|プレイリスト内|재생목록에 있음|In Playlist|En la lista|В плейлисте|Trong danh sách|Na lista|Listede|ในเพลย์ลิสต์
Toggle in playlist|Ajouter/retirer de la liste|プレイリストに追加/削除|재생목록에 추가/제거|In Playlist umschalten|Añadir/quitar de la lista|Добавить/убрать из плейлиста|Thêm/gỡ khỏi danh sách|Adicionar/remover da lista|Listeye ekle/çıkar|เพิ่ม/นำออกจากเพลย์ลิสต์
No matching wallpapers. Clear search or switch filter.|Aucun fond d’écran correspondant. Effacez la recherche ou changez le filtre.|一致する壁紙がありません。検索をクリアするかフィルターを変更してください。|일치하는 배경화면이 없습니다. 검색어를 지우거나 필터를 변경하세요.|Keine passenden Hintergründe. Suche leeren oder Filter ändern.|No hay fondos coincidentes. Borra la búsqueda o cambia el filtro.|Подходящие обои не найдены. Очистите поиск или измените фильтр.|Không tìm thấy hình nền phù hợp. Hãy xóa tìm kiếm hoặc đổi bộ lọc.|Nenhum papel de parede correspondente. Limpe a busca ou altere o filtro.|Eşleşen duvar kağıdı yok. Aramayı temizleyin veya filtreyi değiştirin.|ไม่พบวอลเปเปอร์ที่ตรงกัน ลองล้างการค้นหาหรือเปลี่ยนตัวกรอง
Library is empty. Click "+ Link Local Files (Zero-Copy)" or "Sync Steam WE" to begin.|La bibliothèque est vide. Cliquez sur « + Lier des fichiers locaux (sans copie) » ou « Sync Steam WE » pour commencer.|ライブラリが空です。「+ ローカルファイルを追加（コピーなし）」または「Steam WE を同期」をクリックして開始してください。|라이브러리가 비어 있습니다. "+ 로컬 파일 연결 (무복사)" 또는 "Steam WE 동기화"를 클릭해 시작하세요.|Die Bibliothek ist leer. Klicke auf „+ Lokale Dateien verknüpfen (ohne Kopie)“ oder „Steam WE synchronisieren“.|La biblioteca está vacía. Haz clic en «+ Vincular archivos locales (sin copia)» o «Sincronizar Steam WE».|Библиотека пуста. Нажмите «+ Привязать локальные файлы (без копирования)» или «Синхронизация Steam WE».|Thư viện trống. Nhấn "+ Liên kết tệp cục bộ (không sao chép)" hoặc "Đồng bộ Steam WE" để bắt đầu.|A biblioteca está vazia. Clique em "+ Vincular arquivos locais (sem cópia)" ou "Sincronizar Steam WE".|Kitaplık boş. Başlamak için "+ Yerel Dosya Bağla (Kopyasız)" veya "Steam WE Eşitle" seçeneğine tıklayın.|คลังว่างเปล่า คลิก "+ เชื่อมต่อไฟล์ในเครื่อง (ไม่คัดลอก)" หรือ "ซิงก์ Steam WE" เพื่อเริ่มต้น
Page|Page|ページ|페이지|Seite|Página|Стр.|Trang|Página|Sayfa|หน้า
Playlist|Liste de lecture|プレイリスト|재생목록|Playlist|Lista de reproducción|Плейлист|Danh sách phát|Lista de reprodução|Oynatma listesi|เพลย์ลิสต์
Load playlist|Charger une liste|プレイリストを読み込む|재생목록 불러오기|Playlist laden|Cargar lista|Загрузить плейлист|Tải danh sách|Carregar lista|Liste yükle|โหลดเพลย์ลิสต์
Toggle playlist favorite|Marquer la liste en favori|プレイリストのお気に入り切替|재생목록 즐겨찾기 전환|Playlist als Favorit markieren|Alternar favorito de la lista|Избранный плейлист|Đánh dấu danh sách yêu thích|Favoritar lista|Listeyi favorile|สลับรายการโปรด
Delete list|Suppr. liste|リスト削除|목록 삭제|Liste löschen|Eliminar lista|Удалить список|Xóa danh sách|Excluir lista|Listeyi sil|ลบรายการ
Save list|Enregistrer|リスト保存|목록 저장|Liste speichern|Guardar lista|Сохранить список|Lưu danh sách|Salvar lista|Listeyi kaydet|บันทึกรายการ
Clear|Vider|クリア|비우기|Leeren|Vaciar|Очистить|Xóa hết|Limpar|Temizle|ล้าง
Playlist name...|Nom de la liste...|プレイリスト名を入力...|재생목록 이름 입력...|Name der Playlist...|Nombre de la lista...|Название плейлиста...|Nhập tên danh sách...|Nome da lista...|Oynatma listesi adı...|ชื่อเพลย์ลิสต์...
Rename playlist...|Renommer la liste...|プレイリスト名を変更...|재생목록 이름 변경...|Playlist umbenennen...|Renombrar lista...|Переименовать плейлист...|Đổi tên danh sách...|Renomear lista...|Listeyi yeniden adlandır...|เปลี่ยนชื่อเพลย์ลิสต์...
Remove from playlist|Retirer de la liste|リストから削除|목록에서 제거|Aus Playlist entfernen|Quitar de la lista|Убрать из плейлиста|Gỡ khỏi danh sách|Remover da lista|Listeden çıkar|นำออกจากเพลย์ลิสต์
Click ☑ on any wallpaper card to queue it here, or load a saved playlist above.|Cliquez sur ☑ sur une carte pour l’ajouter ici, ou chargez une liste enregistrée ci-dessus.|壁紙カード右上の ☑ をクリックして追加するか、上から保存済みプレイリストを読み込んでください。|배경화면 카드 오른쪽 상단의 ☑ 를 클릭해 추가하거나 위에서 저장된 재생목록을 불러오세요.|Klicke oben rechts auf ☑ einer Karte zum Hinzufügen oder lade oben eine gespeicherte Playlist.|Haz clic en ☑ en cualquier tarjeta para añadirla aquí o carga una lista guardada arriba.|Нажмите ☑ в углу карточки, чтобы добавить обои, или загрузите сохранённый плейлист выше.|Nhấn ☑ ở góc thẻ hình nền để thêm vào đây, hoặc tải danh sách đã lưu ở trên.|Clique em ☑ em qualquer cartão para adicionar aqui ou carregue uma lista salva acima.|Buraya eklemek için herhangi bir kartın ☑ kutusuna tıklayın veya yukarıdan kayıtlı liste yükleyin.|คลิก ☑ ที่มุมขวาบนของการ์ดวอลเปเปอร์เพื่อเพิ่มลงที่นี่ หรือโหลดเพลย์ลิสต์ที่บันทึกไว้ด้านบน
Wallpaper operation failed|Échec de l’opération de fond d’écran|壁紙の操作に失敗しました|배경화면 작업에 실패했습니다|Hintergrundvorgang fehlgeschlagen|Falló la operación de fondo|Ошибка операции с обоями|Thao tác hình nền thất bại|Falha na operação do papel de parede|Duvar kağıdı işlemi başarısız|การทำงานกับวอลเปเปอร์ล้มเหลว
Failed to import wallpapers|Échec de l’importation des fonds d’écran|壁紙のインポートに失敗しました|배경화면 가져오기에 실패했습니다|Import der Hintergründe fehlgeschlagen|Error al importar fondos|Не удалось импортировать обои|Không thể nhập hình nền|Falha ao importar papéis de parede|Duvar kağıtları içe aktarılamadı|นำเข้าวอลเปเปอร์ไม่สำเร็จ
Could not open Wallpaper Studio|Impossible d’ouvrir le studio de fonds d’écran|壁紙スタジオを開けませんでした|배경화면 스튜디오를 열 수 없습니다|Wallpaper Studio konnte nicht geöffnet werden|No se pudo abrir el estudio de fondos|Не удалось открыть студию обоев|Không thể mở studio hình nền|Não foi possível abrir o estúdio de papéis de parede|Duvar Kağıdı Stüdyosu açılamadı|ไม่สามารถเปิดสตูดิโอวอลเปเปอร์ได้
Left|Gauche|左|왼쪽|Links|Izquierda|Слева|Trái|Esquerda|Sol|ซ้าย
Right|Droite|右|오른쪽|Rechts|Derecha|Справа|Phải|Direita|Sağ|ขวา
L|G|左|좌|L|I|Л|T|E|Sol|ซ
C|C|中|중|M|C|Ц|G|C|Orta|ก
R|D|右|우|R|D|П|P|D|Sağ|ข
Fallback|Repli|代替表示|대체 표시|Ersatz|Respaldo|Резерв|Dự phòng|Alternativo|Yedek|สำรอง
Local image, animated GIF & MP4/WebM video wallpapers with 3-panel portrait modes, history, and smart pause.|Fonds d’écran locaux image, GIF animé et vidéo MP4/WebM avec modes portrait 3 panneaux, historique et pause intelligente.|ローカル画像、アニメーションGIF、MP4/WebM動画の壁紙。縦長3画面モード、履歴、自動一時停止に対応。|로컬 이미지, 움직이는 GIF 및 MP4/WebM 동영상 배경화면과 3분할 세로 모드, 기록, 스마트 일시정지를 지원합니다.|Lokale Bilder, animierte GIFs und MP4/WebM-Videos als Hintergrund mit 3-Panel-Hochformat, Verlauf und automatischer Pause.|Fondos locales de imagen, GIF animado y vídeo MP4/WebM con modos verticales de 3 paneles, historial y pausa inteligente.|Локальные обои из изображений, GIF и видео MP4/WebM с портретным режимом из 3 панелей, историей и умной паузой.|Hình nền cục bộ dạng ảnh, GIF động và video MP4/WebM với chế độ 3 khung dọc, lịch sử và tự động tạm dừng.|Papéis de parede locais de imagem, GIF animado e vídeo MP4/WebM com modos verticais de 3 painéis, histórico e pausa inteligente.|Yerel görsel, hareketli GIF ve MP4/WebM video duvar kağıtları; 3 panelli dikey modlar, geçmiş ve akıllı duraklatma.|วอลเปเปอร์รูปภาพ GIF เคลื่อนไหว และวิดีโอ MP4/WebM ในเครื่อง พร้อมโหมดแนวตั้ง 3 จอ ประวัติ และการหยุดชั่วคราวอัจฉริยะ
Layout|Disposition|レイアウト|레이아웃|Layout|Diseño|Макет|Bố cục|Layout|Düzen|เค้าโครง
Layout mode|Mode de disposition|レイアウトモード|레이아웃 모드|Layout-Modus|Modo de diseño|Режим макета|Chế độ bố cục|Modo de layout|Düzen modu|โหมดเค้าโครง
Importing…|Importation…|インポート中…|가져오는 중…|Wird importiert…|Importando…|Импорт…|Đang nhập…|Importando…|İçe aktarılıyor…|กำลังนำเข้า…
+ Import|+ Importer|+ インポート|+ 가져오기|+ Importieren|+ Importar|+ Импорт|+ Nhập|+ Importar|+ İçe aktar|+ นำเข้า
Importing|Importation|インポート中|가져오는 중|Importiert|Importando|Импорт|Đang nhập|Importando|İçe aktarılıyor|กำลังนำเข้า
Play|Lire|再生|재생|Abspielen|Reproducir|Воспроизвести|Phát|Reproduzir|Oynat|เล่น
Prev|Préc.|前へ|이전|Zurück|Ant.|Пред.|Trước|Ant.|Önceki|ก่อนหน้า
Random|Aléatoire|ランダム|무작위|Zufällig|Aleatorio|Случайно|Ngẫu nhiên|Aleatório|Rastgele|สุ่ม
Wallpaper views|Vues de fonds d’écran|壁紙ビュー|배경화면 보기|Hintergrundansichten|Vistas de fondos|Разделы обоев|Chế độ xem hình nền|Abas de papéis de parede|Duvar kağıdı görünümleri|มุมมองวอลเปเปอร์
Library|Bibliothèque|ライブラリ|라이브러리|Bibliothek|Biblioteca|Библиотека|Thư viện|Biblioteca|Kitaplık|คลังภาพ
Clear History|Effacer l’historique|履歴を消去|기록 지우기|Verlauf leeren|Borrar historial|Очистить историю|Xóa lịch sử|Limpar histórico|Geçmişi Temizle|ล้างประวัติ
Follow active|Suivre l’actif|現在の壁紙に従う|현재 항목 따르기|Aktivem folgen|Seguir activo|Как активные|Theo mục đang dùng|Seguir ativo|Etkin olanı izle|ตามภาพที่ใช้งานอยู่
Swap L↔C|Échanger G↔C|左↔中を入替|좌↔중 바꾸기|L↔M tauschen|Intercambiar I↔C|Поменять Л↔Ц|Đổi T↔G|Trocar E↔C|Sol↔Orta Değiştir|สลับ ซ↔ก
Swap C↔R|Échanger C↔D|中↔右を入替|중↔우 바꾸기|M↔R tauschen|Intercambiar C↔D|Поменять Ц↔П|Đổi G↔P|Trocar C↔D|Orta↔Sağ Değiştir|สลับ ก↔ข
Swap L↔R|Échanger G↔D|左↔右を入替|좌↔우 바꾸기|L↔R tauschen|Intercambiar I↔D|Поменять Л↔П|Đổi T↔P|Trocar E↔D|Sol↔Sağ Değiştir|สลับ ซ↔ข
Rotate ←|Tourner ←|左へ回転|왼쪽 순환|Drehen ←|Rotar ←|Повернуть ←|Xoay ←|Girar ←|Sola Döndür|หมุน ←
Rotate →|Tourner →|右へ回転|오른쪽 순환|Drehen →|Rotar →|Повернуть →|Xoay →|Girar →|Sağa Döndür|หมุน →
Fill Active|Remplir avec l’actif|現在の壁紙で統一|현재 항목으로 채우기|Mit Aktivem füllen|Rellenar con activo|Заполнить текущими|Điền mục đang dùng|Preencher com ativo|Etkin Olanla Doldur|เติมด้วยภาพปัจจุบัน
Select wallpaper|Sélectionner le fond d’écran|壁紙を選択|배경화면 선택|Hintergrund auswählen|Seleccionar fondo|Выбрать обои|Chọn hình nền|Selecionar papel de parede|Duvar kağıdı seç|เลือกวอลเปเปอร์
Rename wallpaper|Renommer le fond d’écran|壁紙の名前を変更|배경화면 이름 바꾸기|Hintergrund umbenennen|Renombrar fondo|Переименовать обои|Đổi tên hình nền|Renomear papel de parede|Duvar kağıdını yeniden adlandır|เปลี่ยนชื่อวอลเปเปอร์
Move left|Déplacer à gauche|左へ移動|왼쪽으로 이동|Nach links|Mover a la izquierda|Сдвинуть влево|Chuyển sang trái|Mover para a esquerda|Sola taşı|ย้ายไปทางซ้าย
Move right|Déplacer à droite|右へ移動|오른쪽으로 이동|Nach rechts|Mover a la derecha|Сдвинуть вправо|Chuyển sang phải|Mover para a direita|Sağa taşı|ย้ายไปทางขวา
Confirm|Confirmer|確認|확인|Bestätigen|Confirmar|Подтвердить|Xác nhận|Confirmar|Onayla|ยืนยัน
Del|Suppr.|削除|삭제|Entf.|Elim.|Удал.|Xóa|Excl.|Sil|ลบ
No switch history yet. Pick any wallpaper to record it here.|Aucun historique pour le moment. Sélectionnez un fond d’écran pour l’enregistrer ici.|切り替え履歴はまだありません。壁紙を選択するとここに記録されます。|아직 전환 기록이 없습니다. 배경화면을 선택하면 여기에 기록됩니다.|Noch kein Wechselverlauf. Wähle einen Hintergrund aus, um ihn hier zu speichern.|Aún no hay historial. Elige un fondo para registrarlo aquí.|История переключений пуста. Выберите любые обои, чтобы сохранить их здесь.|Chưa có lịch sử chuyển đổi. Chọn hình nền bất kỳ để lưu tại đây.|Ainda não há histórico. Escolha um papel de parede para registrar aqui.|Henüz geçiş geçmişi yok. Buraya kaydetmek için bir duvar kağıdı seçin.|ยังไม่มีประวัติการสลับ เลือกวอลเปเปอร์ใดก็ได้เพื่อบันทึกที่นี่
Library is empty. Click "+ Import" to pick local JPG/PNG/WebP/AVIF/GIF/MP4/WebM/MOV files.|La bibliothèque est vide. Cliquez sur « + Importer » pour choisir des fichiers locaux JPG/PNG/WebP/AVIF/GIF/MP4/WebM/MOV.|ライブラリが空です。「+ インポート」をクリックしてローカルの JPG/PNG/WebP/AVIF/GIF/MP4/WebM/MOV ファイルを選択してください。|라이브러리가 비어 있습니다. "+ 가져오기"를 눌러 로컬 JPG/PNG/WebP/AVIF/GIF/MP4/WebM/MOV 파일을 선택하세요.|Die Bibliothek ist leer. Klicke auf „+ Importieren“, um lokale JPG/PNG/WebP/AVIF/GIF/MP4/WebM/MOV-Dateien zu wählen.|La biblioteca está vacía. Haz clic en «+ Importar» para elegir archivos locales JPG/PNG/WebP/AVIF/GIF/MP4/WebM/MOV.|Библиотека пуста. Нажмите «+ Импорт», чтобы выбрать локальные файлы JPG/PNG/WebP/AVIF/GIF/MP4/WebM/MOV.|Thư viện trống. Nhấn "+ Nhập" để chọn tệp cục bộ JPG/PNG/WebP/AVIF/GIF/MP4/WebM/MOV.|A biblioteca está vazia. Clique em "+ Importar" para escolher arquivos locais JPG/PNG/WebP/AVIF/GIF/MP4/WebM/MOV.|Kitaplık boş. Yerel JPG/PNG/WebP/AVIF/GIF/MP4/WebM/MOV dosyaları seçmek için "+ İçe aktar" düğmesine tıklayın.|คลังว่างเปล่า คลิก "+ นำเข้า" เพื่อเลือกไฟล์ในเครื่อง JPG/PNG/WebP/AVIF/GIF/MP4/WebM/MOV
Dimming|Assombrissement|暗さ調整|어둡게|Abdunklung|Oscurecimiento|Затемнение|Làm tối|Escurecimento|Karartma|ความมืดฉากหลัง
Blur|Flou|ぼかし|흐림|Weichzeichnen|Desenfoque|Размытие|Làm mờ|Desfoque|Bulanıklık|ความเบลอ
Playback speed|Vitesse de lecture|再生速度|재생 속도|Wiedergabetempo|Velocidad de reproducción|Скорость воспроизведения|Tốc độ phát|Velocidade de reprodução|Oynatma hızı|ความเร็วในการเล่น
Fit|Alignement|配置|정렬|Ausrichtung|Ajuste|Выравнивание|Căn chỉnh|Alinhamento|Hizalama|การจัดวาง
Fit position|Position d’alignement|配置位置|정렬 위치|Ausrichtungsposition|Posición de ajuste|Позиция выравнивания|Vị trí căn chỉnh|Posição de alinhamento|Hizalama konumu|ตำแหน่งการจัดวาง
3-Panel Perf|Perf. 3 panneaux|3画面性能|3분할 성능|3-Panel-Leistung|Rend. 3 paneles|Режим 3 панелей|Hiệu năng 3 khung|Desempenho 3 painéis|3 Panel Perf.|ประสิทธิภาพ 3 จอ
3-panel performance mode|Mode de performance 3 panneaux|3画面パフォーマンスモード|3분할 성능 모드|3-Panel-Leistungsmodus|Modo de rendimiento de 3 paneles|Режим производительности 3 панелей|Chế độ hiệu năng 3 khung|Modo de desempenho de 3 painéis|3 panel performans modu|โหมดประสิทธิภาพ 3 จอ
Frosted glass shell|Interface verre dépoli|すりガラスUI|반투명 유리 UI|Milchglas-Oberfläche|Interfaz de vidrio esmerilado|Матовое стекло интерфейса|Giao diện kính mờ|Interface vidro fosco|Buzlu cam arayüzü|อินเทอร์เฟซกระจกฝ้า
Pause on blur|Mettre en pause hors focus|非アクティブ時に一時停止|포커스 해제 시 일시정지|Bei Fokusverlust pausieren|Pausar al perder el foco|Пауза при потере фокуса|Tạm dừng khi mất tiêu điểm|Pausar ao perder o foco|Odak kaybında duraklat|หยุดชั่วคราวเมื่อหน้าต่างไม่โฟกัส
Pause when hidden|Mettre en pause si masqué|非表示時に一時停止|숨김 시 일시정지|Wenn ausgeblendet pausieren|Pausar al ocultar|Пауза при скрытии|Tạm dừng khi ẩn|Pausar quando oculto|Gizliyken duraklat|หยุดชั่วคราวเมื่อซ่อนหน้าต่าง
Respect reduced motion|Respecter la réduction d’animations|視覚効果の軽減に従う|동작 줄이기 설정 따르기|Reduzierte Bewegung beachten|Respetar movimiento reducido|Учитывать снижение анимации|Tuân theo giảm chuyển động|Respeitar movimento reduzido|Azaltılmış hareketi dikkate al|ทำตามการตั้งค่าลดการเคลื่อนไหว
Try "Open Wallpaper Studio" for dedicated same-origin playback|Essayez « Ouvrir le studio de fonds d’écran » pour une lecture dédiée de même origine|専用の同一オリジン再生には「壁紙スタジオを開く」をお試しください|전용 동일 출처 재생을 위해 "배경화면 스튜디오 열기"를 사용해 보세요|Probiere „Wallpaper Studio öffnen“ für eine eigene Same-Origin-Wiedergabe|Prueba «Abrir estudio de fondos» para reproducción dedicada del mismo origen|Попробуйте «Открыть студию обоев» для воспроизведения на выделенной странице|Hãy thử "Mở studio hình nền" để phát trên trang cục bộ riêng|Experimente "Abrir estúdio de papéis de parede" para reprodução dedicada na mesma origem|Ayrılmış aynı kaynaklı oynatma için "Duvar Kağıdı Stüdyosunu Aç" seçeneğini deneyin|ลองใช้ "เปิดสตูดิโอวอลเปเปอร์" สำหรับการเล่นแบบแยกหน้าเฉพาะ
Only copies you explicitly import are stored locally; deleting removes only the managed copy and never touches original files. Disable anytime for clean teardown.|Seules les copies que vous importez explicitement sont stockées localement ; la suppression retire uniquement la copie gérée sans jamais toucher aux fichiers d’origine. Désactivez à tout moment pour tout retirer proprement.|明示的にインポートしたコピーのみがローカルに保存されます。削除すると管理対象コピーのみが消去され、元のファイルには一切触れません。いつでも無効にして完全に解除できます。|직접 가져온 복사본만 로컬에 저장되며, 삭제 시 관리되는 복사본만 제거되고 원본 파일은 건드리지 않습니다. 언제든 꺼서 깔끔하게 해제할 수 있습니다.|Nur ausdrücklich importierte Kopien werden lokal gespeichert; Löschen entfernt nur die verwaltete Kopie und lässt Originaldateien unberührt. Jederzeit für vollständigen Rückbau deaktivierbar.|Solo se guardan localmente las copias que importes; eliminar borra únicamente la copia gestionada y nunca toca los archivos originales. Desactívalo en cualquier momento para revertir todo limpiamente.|Локально хранятся только явно импортированные копии; удаление затрагивает лишь управляемую копию и не трогает исходные файлы. Отключите в любой момент для полного сброса.|Chỉ các bản sao bạn chủ động nhập mới được lưu cục bộ; xóa chỉ gỡ bản sao được quản lý và không bao giờ chạm tới tệp gốc. Có thể tắt bất cứ lúc nào để khôi phục sạch sẽ.|Somente as cópias importadas por você ficam salvas localmente; excluir remove apenas a cópia gerenciada e nunca altera os arquivos originais. Desative a qualquer momento para remover tudo.|Yalnızca açıkça içe aktardığınız kopyalar yerel olarak saklanır; silme işlemi yalnızca yönetilen kopyayı kaldırır ve orijinal dosyalara dokunmaz. Temiz kaldırma için istediğiniz zaman kapatabilirsiniz.|เก็บเฉพาะสำเนาที่คุณนำเข้าไว้ในเครื่องเท่านั้น การลบจะลบเฉพาะสำเนาที่จัดการโดยไม่แตะไฟล์ต้นฉบับ และปิดใช้งานได้ทุกเมื่อเพื่อคืนค่าอย่างสมบูรณ์
Wallpaper Engine is unavailable|Le moteur de fonds d’écran est indisponible|壁紙エンジンを利用できません|배경화면 엔진을 사용할 수 없습니다|Wallpaper Engine ist nicht verfügbar|El motor de fondos no está disponible|Движок обоев недоступен|Công cụ hình nền không khả dụng|O motor de papéis de parede está indisponível|Duvar Kağıdı Motoru kullanılamıyor|เอนจินวอลเปเปอร์ไม่พร้อมใช้งาน
An import is already running|Une importation est déjà en cours|インポートはすでに実行中です|가져오기가 이미 진행 중입니다|Ein Import läuft bereits|Ya hay una importación en curso|Импорт уже выполняется|Đang có tiến trình nhập khác|Uma importação já está em andamento|Bir içe aktarma zaten sürüyor|กำลังดำเนินการนำเข้าอยู่แล้ว
Empty file or size limit exceeded|Fichier vide ou limite de taille dépassée|ファイルが空かサイズ上限を超えています|빈 파일이거나 크기 제한을 초과했습니다|Leere Datei oder Größenlimit überschritten|Archivo vacío o límite de tamaño superado|Пустой файл или превышен лимит размера|Tệp rỗng hoặc vượt quá giới hạn dung lượng|Arquivo vazio ou limite de tamanho excedido|Boş dosya veya boyut sınırı aşıldı|ไฟล์ว่างเปล่าหรือขนาดเกินขีดจำกัด
Wallpaper Studio is unavailable (check that Sidecar Web UI is running)|Le studio de fonds d’écran est indisponible (vérifiez que l’interface Web Sidecar est lancée)|壁紙スタジオを利用できません（Sidecar Web UI が起動しているか確認してください）|배경화면 스튜디오를 사용할 수 없습니다 (Sidecar 웹 UI 실행 여부를 확인하세요)|Wallpaper Studio ist nicht verfügbar (prüfe, ob die Sidecar-Weboberfläche läuft)|El estudio de fondos no está disponible (comprueba que la interfaz web Sidecar esté activa)|Студия обоев недоступна (проверьте, запущен ли веб-интерфейс Sidecar)|Studio hình nền không khả dụng (hãy kiểm tra giao diện web Sidecar đang chạy)|O estúdio de papéis de parede está indisponível (verifique se a interface web do Sidecar está em execução)|Duvar Kağıdı Stüdyosu kullanılamıyor (Sidecar Web arayüzünün çalıştığını kontrol edin)|สตูดิโอวอลเปเปอร์ไม่พร้อมใช้งาน (ตรวจสอบว่า Sidecar Web UI กำลังทำงานอยู่)
Volume|Volume|動画音量|동영상 음량|Lautstärke|Volumen|Громкость|Âm lượng|Volume|Ses düzeyi|ระดับเสียง
Mute|Couper le son|ミュート|음소거|Stummschalten|Silenciar|Без звука|Tắt tiếng|Silenciar|Sesi kapat|ปิดเสียง
Unmute|Réactiver le son|ミュート解除|음소거 해제|Ton einschalten|Activar sonido|Включить звук|Bật tiếng|Ativar som|Sesi aç|เปิดเสียง
Muted|Muet|ミュート中|음소거됨|Stumm|Silenciado|Без звука|Đã tắt tiếng|Mudo|Sessiz|ปิดเสียงแล้ว
🔇 Muted|🔇 Muet|🔇 ミュート中|🔇 음소거됨|🔇 Stumm|🔇 Silenciado|🔇 Без звука|🔇 Đã tắt tiếng|🔇 Mudo|🔇 Sessiz|🔇 ปิดเสียงแล้ว
+ List|+ Liste|+ リスト|+ 목록|+ Liste|+ Lista|+ В список|+ Danh sách|+ Lista|+ Liste|+ รายการ
✓ In list|✓ Dans la liste|✓ リスト内|✓ 목록에 있음|✓ In Liste|✓ En la lista|✓ В списке|✓ Trong danh sách|✓ Na lista|✓ Listede|✓ อยู่ในรายการ
Add to current playlist|Ajouter à la liste actuelle|現在のプレイリストに追加|현재 재생목록에 추가|Zur aktuellen Playlist hinzufügen|Añadir a la lista actual|Добавить в текущий плейлист|Thêm vào danh sách hiện tại|Adicionar à lista atual|Mevcut listeye ekle|เพิ่มลงเพลย์ลิสต์ปัจจุบัน
Remove from current playlist|Retirer de la liste actuelle|現在のプレイリストから削除|현재 재생목록에서 제거|Aus aktueller Playlist entfernen|Quitar de la lista actual|Убрать из текущего плейлиста|Gỡ khỏi danh sách hiện tại|Remover da lista atual|Mevcut listeden çıkar|นำออกจากเพลย์ลิสต์ปัจจุบัน
☆ Pin|☆ Favori|☆ お気に入り|☆ 즐겨찾기|☆ Merken|☆ Favorito|☆ В избранное|☆ Yêu thích|☆ Favoritar|☆ Sabitle|☆ ปักหมุด
★ Pinned|★ Favori|★ お気に入り済|★ 즐겨찾기됨|★ Gemerkt|★ Favorito|★ Избранное|★ Đã thích|★ Favorito|★ Sabitlendi|★ ปักหมุดแล้ว
+ Add active|+ Ajouter l’actif|+ 現在の壁紙を追加|+ 현재 배경화면 추가|+ Aktives hinzufügen|+ Añadir actual|+ Добавить текущие|+ Thêm hình hiện tại|+ Adicionar atual|+ Etkin olanı ekle|+ เพิ่มภาพปัจจุบัน
Save as new|Enregistrer comme nouvelle|新規リストとして保存|새 목록으로 저장|Als neue speichern|Guardar como nueva|Сохранить как новый|Lưu thành danh sách mới|Salvar como nova|Yeni olarak kaydet|บันทึกเป็นรายการใหม่
Click + on any wallpaper card or "+ List" to queue it here, or load a saved playlist above.|Cliquez sur + sur une carte ou sur « + Liste » pour l’ajouter ici, ou chargez une liste enregistrée ci-dessus.|壁紙カードの + または「+ リスト」をクリックして追加するか、上から保存済みプレイリストを読み込んでください。|배경화면 카드의 + 또는 "+ 목록"을 클릭해 추가하거나 위에서 저장된 재생목록을 불러오세요.|Klicke auf + einer Karte oder „+ Liste“ zum Hinzufügen oder lade oben eine gespeicherte Playlist.|Haz clic en + en cualquier tarjeta o en «+ Lista» para añadirla aquí, o carga una lista guardada arriba.|Нажмите + на карточке или «+ В список», чтобы добавить сюда, либо загрузите сохранённый плейлист выше.|Nhấn + trên thẻ hình nền hoặc "+ Danh sách" để thêm vào đây, hoặc tải danh sách đã lưu ở trên.|Clique em + em qualquer cartão ou "+ Lista" para adicionar aqui, ou carregue uma lista salva acima.|Buraya eklemek için karttaki + veya "+ Liste" düğmesine tıklayın ya da yukarıdan kayıtlı liste yükleyin.|คลิก + บนการ์ดวอลเปเปอร์หรือ "+ รายการ" เพื่อเพิ่มลงที่นี่ หรือโหลดเพลย์ลิสต์ที่บันทึกไว้ด้านบน
`.trim().split('\n').map(row => row.split('|'));

const uiEntriesByLang = Object.fromEntries(
  PACK_LANGUAGES.map((lang, idx) => [
    lang,
    Object.freeze(Object.fromEntries(uiRows.map(([key, ...vals]) => [key, vals[idx]])))
  ])
);

export function normalizeWallpaperLocale(raw) {
  const tag = String(raw || '').split(/[.@]/)[0].trim().replaceAll('_', '-').toLowerCase();
  if (/^zh(?:-|$)/.test(tag)) return /^zh-(?:hant|tw|hk|mo)(?:-|$)/.test(tag) ? 'zh-TW' : 'zh-CN';
  return 'en';
}

export function getWallpaperMessages(language) {
  const key = normalizeWallpaperLocale(language);
  return Object.hasOwn(WALLPAPER_MESSAGES, key) ? WALLPAPER_MESSAGES[key] : WALLPAPER_MESSAGES.en;
}

export function wallpaperUiEntries(language) {
  return Object.hasOwn(uiEntriesByLang, language) ? uiEntriesByLang[language] : {};
}
