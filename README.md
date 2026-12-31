# Video Downloader

YouTube, Facebook, TikTok, Instagram video link එකක් paste කරලා,
quality එක (144p–2160p, තියෙන තරමට) හෝ Audio තෝරලා download කරන
website එක + mobile app එක.

> ⚠️ තමන්ට අයිතිය හෝ අවසරය තියෙන, public videos පමණක් download කරන්න.
> Private / login ඕනේ videos වැඩ කරන්නේ නෑ.

## කොටස්

| කොටස | තැන | විස්තර |
|---|---|---|
| Website + PWA (mobile install පුළුවන්) | `index.html`, `manifest.webmanifest`, `sw.js` | Vercel එකේ host වෙනවා |
| API (Vercel serverless) | `api/info.py`, `api/download.py` | yt-dlp + ffmpeg merge |
| Mobile app (Android/iOS) | `mobile/` | Expo / React Native, එකම API එක |
| Full backend (Docker) | `server/`, `Dockerfile` | දිග videos / වැඩි quality සඳහා VPS/Render |

## GitHub + Vercel deploy

1. මේ repo එක GitHub එකට push කරන්න.
2. Vercel → **Add New Project** → repo එක import කරන්න → **Deploy**.
   (Framework preset: Other. Build command ඕනේ නෑ.)
3. ලැබෙන URL එක mobile app එකේ `mobile/App.js` → `API_BASE` එකට දාන්න.

Vercel free plan එකේ function එකක් තත්පර 60කින් නවතිනවා — ඒ නිසා
දිග / ලොකු quality videos fail වෙන්න පුළුවන්. එහෙම ඕනේ නම් Docker
backend එක (`docker compose up`) VPS එකක දාලා, website එකේ
`localStorage.apiBase` එකටයි mobile `API_BASE` එකටයි ඒ URL එක දාන්න.

## Mobile app

```bash
cd mobile
npm install
npx expo start          # phone එකේ Expo Go app එකෙන් QR scan කරන්න
```

APK එකක් හදන්න (EAS):

```bash
npm install -g eas-cli
eas build -p android --profile preview   # install කරන්න පුළුවන් APK එකක් ලැබෙනවා
```

Website එක phone එකෙන් open කරලා **"Mobile App එක install කරන්න"**
button එකෙන් PWA එකක් විදිහටත් install කරන්න පුළුවන්. Share menu එකෙන්
link එකක් app එකට share කරන්නත් පුළුවන් (share target).

## Local run (Docker backend)

```bash
docker compose up --build
# http://localhost:8000
```

## API

- `POST /api/info` — `{"url": "..."}` → title, thumbnail, duration, qualities[]
- `GET /api/download?url=...&quality=720` — MP4 file එක
  (`quality`: 144/240/360/480/720/1080/1440/2160/best/audio)
- `GET /api/health`

## Live

- Website: https://video-downloader-lilac-ten.vercel.app
- GitHub: https://github.com/vidushashashiru-cloud/video-downloader

සටහන: YouTube එක Vercel එකේ datacenter IP එක block කරන නිසා ("Sign in to
confirm you're not a bot") YouTube links Vercel එකේ fail වෙන්න පුළුවන්.
TikTok වැඩ කරනවා test කරලා තියෙනවා. YouTube ඕනේ නම්: (1) Docker backend
එක තමන්ගේ computer/VPS එකේ run කරන්න, නැත්නම් (2) තමන්ගේ browser එකෙන්
export කරපු cookies.txt එක base64 කරලා Vercel env var `COOKIES_B64` එකට
දාන්න (cookies කාටවත් share කරන්න එපා).

## Mobile app: local-first

Mobile app එක default **Auto** mode එකේ වැඩ කරන්නේ phone එකෙන්මයි
(local extraction, phone එකේ connection එකෙන්) — server එකක් ඕනේ නෑ.
Local එකෙන් බැරි වුණොත්, නැත්නම් audio+video merge කරන්න ඕනේ quality
එකක් තේරුවොත් විතරක් cloud server එකට (Vercel) සම්බන්ද වෙනවා.
Mode එක Auto / 📱 Local / ☁️ Cloud විදිහට මාරු කරන්න පුළුවන්.

**Local server mode:** app එකේ 📡 toggle එක on කළාම phone එක Wi-Fi
network එකේ server එකක් වෙනවා (`http://<phone-ip>:8765`) — PC එකෙන් /
වෙන phone එකකින් ඒ address එකට ගිහින් `/api/info`, `/api/download`
use කරන්න පුළුවන්. මේකට EAS/dev build එක ඕනේ (Expo Go එකේ native
module එක නෑ, ඒත් app එකේ local download වැඩ කරනවා).
