# Безпека Driver-Aps — що налаштувати в консолях

Код програми вже захищений (правила бази, захисні заголовки сайту, створення облікових записів лише
через сервер, надійні паролі, безпечний вихід). Але частину захисту вмикають лише в консолях —
це може зробити тільки власник. Порядок — від найважливішого.

## 1. Вимкнути публічну реєстрацію (після оновлення 0.1.42)
Ключ Firebase в апці відкритий (так задумано), тому без цього будь-хто міг створити собі обліковий запис.
Тепер людей додає лише сервер, тож реєстрацію можна вимкнути.

1. Спершу перевір, що оновлення розгорнуто (GitHub → Actions — зелено, крок «Deploy push functions» без
   попередження) і що додавання нового водія працює.
2. Firebase Console → **Authentication** → **Settings** → **User actions** →
   зніми галочку **Enable create (sign-up)** → Save.
3. Там само: **Enable delete** — теж зняти (видаляти облікові записи може лише адміністратор у консолі).

Якщо крок функцій у GitHub Actions жовтий з помилкою про IAM / «setIamPolicy» — сервісному акаунту
бракує ролі. Google Cloud Console → IAM → сервісний акаунт GitHub → додати роль **Cloud Functions Admin**
(або **Cloud Run Admin**). Поки функції немає, апка додає людей по-старому (реєстрацію тоді не вимикай).

## 2. Захист облікових записів
- Firebase Console → Authentication → Settings → **Password policy**: увімкнути, мінімум **8** символів,
  вимагати **цифри** й **малі літери** (апка й сервер уже вимагають те саме).
- Там само → **User enumeration protection** (захист від перебору email) — має бути **увімкнено**.
- **Authorized domains**: лишити тільки `driver-aps.web.app`, `driver-aps.firebaseapp.com` (і `localhost`,
  якщо потрібно для розробки). Решту видалити.
- Твій обліковий запис адміністратора в апці: довгий пароль, ніде більше не використаний.
- Google-акаунт, з якого заходиш у Firebase / Google Cloud, і GitHub: **двоетапна перевірка (2FA)**.
  Це найважливіше — хто має доступ до консолі, той має доступ до всього.

## 3. Обмежити ключ апки
Google Cloud Console → **APIs & Services → Credentials** → ключ «Browser key (auto created by Firebase)»:
- **Application restrictions → Websites**: `https://driver-aps.web.app/*`, `https://driver-aps.firebaseapp.com/*`
- **API restrictions → Restrict key**: Identity Toolkit API, Token Service API, Cloud Firestore API,
  Firebase Installations API, FCM Registration API, Firebase Cloud Messaging API.
Тоді ключ не спрацює з чужих сайтів і для інших сервісів.

## 4. Сховище файлів (резервні копії)
Firebase Console → **Storage → Rules**: має бути `allow read, write: if false;` (оновлення 0.1.42 публікує
це саме, крок «Deploy Storage rules» у GitHub Actions). Якщо там «test mode» з датою — копії бази були відкриті.

## 5. Гроші й тривога
Google Cloud Console → **Billing → Budgets & alerts**: бюджет, напр., 10 € на місяць зі сповіщенням на 50 / 90 / 100 %.
Якщо хтось почне «бомбити» базу запитами — дізнаєшся одразу.

## 6. GitHub
- Репозиторій — **Private** (Settings → General → Danger Zone → Change visibility).
- Settings → Branches → **Branch protection** для `main`: заборонити видалення й примусовий push.
- Секрет `FIREBASE_SERVICE_ACCOUNT` — лише в Actions secrets; ключ сервісного акаунта раз на рік
  замінювати (Google Cloud → IAM → Service accounts → Keys → новий ключ, старий видалити).
- Ролі сервісного акаунта — лише потрібні: Firebase Hosting Admin, Firebase Rules Admin,
  Cloud Functions Admin (або Developer), Cloud Datastore Index Admin, Service Account User.

## 7. App Check (наступний крок, за бажанням)
Захищає базу від запитів не з нашої апки (боти, скрипти). Потрібен ключ reCAPTCHA Enterprise:
Firebase Console → **App Check** → зареєструвати веб-апку → надіслати ключ розробнику; після
перевірки — увімкнути «Enforce» для Firestore і Functions.

## Що вже зроблено в коді
- Правила бази: кожен бачить лише своє (водій — свої зміни; керівник проєкту — свій проєкт; кадри — без змін і кілометражу).
- Захисні заголовки сайту: CSP, заборона вбудовування в чужі сайти, HSTS тощо.
- Облікові записи створює лише сервер (перевіряє, хто просить); новий пароль — тимчасовий, при першому вході людина міняє.
- Паролі: щонайменше 8 символів, літери й цифри, не з найпоширеніших.
- «Вийти»: телефон більше не отримує сповіщень цієї людини; копію бази й особисті дані стерто з пристрою.
- Сховище файлів закрите для апки й браузера; журнали сервера без імен і текстів сповіщень.
- Залежності без відомих вразливостей (`npm audit`).
