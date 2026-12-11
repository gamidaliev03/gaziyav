# Gaziyav — десять направлений ChatGPT

Обновлено 2026-12-11 17:54:28 +07. Root + три агента, направления идут волнами. Gemini не является зависимостью.

Установлена/принята119 source2e34e5e, BUILD_ID ebhzSChmeI_u_CaoBcDsV; backup118.558+30+53 тестов PASS; tsc/i18n/build/signature PASS; native17s/510frames export/decode, реальные Cocoa close/save действия и post-install7/7.

120: development, integration120/dev/chatgpt-120-integrated. Сейчас **quiet performance audit**: пользователь отметил media/source/selection/drag лаги. Тяжёлые проверки остановлены; user app открыт, не трогать. Source/MD работа продолжается.

|№|Направление|Проверенный результат / текущая задача|Владелец|
|---|---|---|---|
|01|Translator/project/async|Project-scoped takes/abort/price/File приняты118; дальше lifetime проверка|Root / очередь|
|02|Voice/Lipsync/tools|Trim/footer118; единая preflight119;120 действие Voice ближе к форме|Root|
|03|Attachments/AI Video/Image|Slots118;120 полные8режимов+keyboard,32cases PASS; native впереди|Root / Dept08 author|
|04|Дизайн|120 окна/buttons/focus/contrast/reduced motion: author45+OS1, peer397assertions PASS; layout сохранён|Dept07 author / Dept08 peer|
|05|Timeline/монтаж|119 toolbar wrap; сейчас selection/drag source hotpath audit|Root|
|06|Player/Inspector/effects|119 stable tabs;120 responsive context6author+73peerassertions PASS; сейчас source preview/decode lifetime. FX focus не подтверждён|Dept07 / root|
|07|Media/Text/Audio|119 Captions UI;120 AutoLyrics late-result cross-project bug подтверждён, authorfix14cases PASS/peer pending. Media pool/grid/thumb audit|Dept06 lyrics / Dept08 media|
|08|Export/jobs|119 WriteStream close/error race исправлена; реальный17s decode0; Jobs actions доступны|Root / Dept06|
|09|Storage/API|119 close false/reject/timeout guard+fresh save после cleanup native PASS. Process-wide cancel caveats документированы|Root / Dept06|
|10|QA/performance|Exact-source/independent peer/native. Сейчас source-only; тяжёлые checks последовательно после root release|Root + independent peer|

Читать START_HERE → ACTIVE_WORK/PHASE → JOURNAL → department report. Finding воспроизводить до исправления. Не выдавать чтение кода за benchmark. Совершенствовать существующие инструменты и каждую деталь, не перегружать продукт. Выпуск следует проверенному полезному пакету, установка не прерывает пользователя.
