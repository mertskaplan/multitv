<div align="center">

<img src="https://multitv.mertskaplan.com/plugins/brand/public/share.png" width="640" alt="Multi TV">

[![License](https://img.shields.io/github/license/mertskaplan/multitv)](https://github.com/mertskaplan/multitv/blob/main/LICENSE) [![Release](https://img.shields.io/github/v/release/mertskaplan/multitv)](https://github.com/mertskaplan/multitv/releases) [![Last commit](https://img.shields.io/github/last-commit/mertskaplan/multitv)](https://github.com/mertskaplan/multitv/commits/main) [![Website](https://img.shields.io/website?url=https%3A%2F%2Fmultitv.mertskaplan.com)](https://multitv.mertskaplan.com) [![Docker image size](https://img.shields.io/docker/image-size/mertskaplan/multitv/latest)](https://hub.docker.com/r/mertskaplan/multitv) [![Docker pulls](https://img.shields.io/docker/pulls/mertskaplan/multitv)](https://hub.docker.com/r/mertskaplan/multitv)

</div>

# Multi TV - Birçok canlı yayın tek ekranda

[English](https://github.com/mertskaplan/multitv/blob/main/README.md)

Multi TV, m3u8 adreslerinden ve YouTube'dan 25'e kadar canlı yayını tarayıcıda yan yana oynatır. Kendi sunucunuzda çalışır: küçük bir Node.js sunucusu yeter, üyelik ve veritabanı yoktur.

**Canlı:** [multitv.mertskaplan.com](https://multitv.mertskaplan.com)

> **3. sürüm sıfırdan yeniden yazıldı.** Önceki PHP uygulaması artık geliştirilmiyor; [v2.0 sürümünden](https://github.com/mertskaplan/multitv/releases/tag/v2.0) ve [`2.x` dalından](https://github.com/mertskaplan/multitv/tree/2.x) erişilebilir.

## 📺 Ekran görüntüleri

<div align="center">
<img src="https://multitv.mertskaplan.com/plugins/brand/public/screenshot-wide.png" width="75%" alt="Geniş ekranda on kanallı duvar"> <img src="https://multitv.mertskaplan.com/plugins/brand/public/screenshot-narrow.png" width="21%" alt="Aynı duvar telefonda">
</div>

*Görüntüler canlı sitedendir; oradaki kanallar ve kumanda düğmesi sitenin kendi eklentilerinden gelir. Logolar sahiplerine aittir.*

## ✨ Özellikler

- **İki yayın türü, aynı düğmeler:** m3u8 ve YouTube yayınları aynı görünür ve aynı şekilde yönetilir.
- **Tek tıkla ses:** Tek tıklama kanalın sesini açar ve diğerlerini susturur, çift tıklama tam ekran yapar. Ayarlardan birden fazla kanalın aynı anda ses vermesine ve her kanalın ses düzeyinin ayrı ayarlanmasına izin verilebilir.
- **Size göre dizilim:** 1-25 kanal, çoğu sayı için birden fazla dizilim; kanallar sürüklenerek yer değiştirir.
- **Oynatma seçenekleri:** Yayın izin veriyorsa her kanal için görüntü kalitesi, oynatma hızı ve YouTube altyazısı.
- **Alternatif adresler:** Bir yayın açılmazsa sıradaki denenir.
- **Kayıtlı düzenler:** Düzenler cihazda saklanır, bağlantıyla paylaşılır.
- **16 arayüz dili,** sağdan sola yazılanlar dahil. Kanallar arayüz dilinden ayrı olarak yayın diline ve gruba göre seçilir.
- **Eklentiler:** Uygulamayı değiştirmeden kanal listesi, sayfa ve işlev ekler.

Uygulama kanalsız gelir; bkz. [Kanallar](#-kanallar).

## 🐋 Docker ile çalıştırma

Kendi bilgisayarınızda denemek için:

```sh
docker run -d --name multitv -p 127.0.0.1:3000:3000 -e BASE_URL=http://localhost:3000 mertskaplan/multitv
```

<http://localhost:3000> adresini açın ve yayınlarınızı ayarlardan ekleyin.

### Docker Compose

Kalıcı kurulum için, içinde boş bir `plugins` klasörü ve kanal listesi olan bir klasör hazırlayın:

```sh
mkdir -p multitv/plugins && cd multitv
curl -LO https://raw.githubusercontent.com/mertskaplan/multitv/main/channels.json
```

İkisi de ilk açılıştan önce var olmalıdır; yoksa Docker onları root kullanıcısına ait klasörler olarak açar. `plugins/` klasörüne 1000 numaralı kullanıcı yazabilmelidir. Yanlarına şunu `compose.yaml` adıyla kaydedin ve `BASE_URL` değerini yazın:

```yaml
services:
  multitv:
    image: mertskaplan/multitv:latest
    init: true
    restart: unless-stopped
    environment:
      BASE_URL: https://multitv.example.com
    ports:
      - "127.0.0.1:3000:3000"
    volumes:
      - ./plugins:/app/plugins
      - ./channels.json:/app/channels.json:ro
```

```sh
docker compose up -d                              # başlatır
docker compose pull && docker compose up -d       # günceller
```

Uygulama `127.0.0.1:3000` adresini dinler. Önüne HTTPS sağlayan bir ters vekil sunucu koyun.

### Etiketler

| Etiket | İçeriği |
|---|---|
| `latest` | En yeni sürüm |
| `3`, `3.0` | 3 ya da 3.0 içindeki en yeni sürüm |
| `3.0.1` | Yalnızca bu sürüm |

İmajlar `linux/amd64` ve `linux/arm64` için derlenir.

### Ayarlar

Bunları `environment` altına yazın.

| Ayar | Anlamı |
|---|---|
| `BASE_URL` | Sitenin herkese açık adresi, yol olmadan. Zorunlu. |
| `DEFAULT_LANG` | Tarayıcı dili desteklenmeyen ziyaretçilerin dili. Varsayılan: `en` |
| `NOINDEX` | `true` ise sitenin tamamı arama motorlarına kapatılır: her sayfa `noindex` der. |
| `SOURCE_URL` | Çalıştırdığınız kaynak kodunun adresi. Boşsa ayarların altındaki bağlantı özgün projeye gider. |
| `ADMIN_PASSWORD_HASH` | Eklentilerin yönetim sayfalarını açar (`/api/plugins/<id>/admin`). `docker run --rm -it mertskaplan/multitv node server/admin.ts` parola sorar ve satırı verir. |
| `PORT` | Uygulamanın konteyner içinde dinlediği bağlantı noktası. Varsayılan: `3000`. Kaynak kodundaki `.env` dosyasında makinenizdeki bağlantı noktasıdır. |

Kodu değiştirip başkalarının kullanımına açarsanız lisans, kaynak kodunuzu onlara sunmanızı gerektirir: `SOURCE_URL` değerine kendi deponuzu yazın.

Hiç kanalı olmayan dilin sayfaları arama motorlarına kapalıdır. Kanal sayısı sayfalarından yalnızca 4, 6, 9 ve 16 kanallı olanlar açıktır.

## 🛠 Kaynaktan çalıştırma

Docker gerekir.

```sh
git clone https://github.com/mertskaplan/multitv.git && cd multitv
cp .env.example .env    # ardından .env içinde BASE_URL değerini yazın
docker compose up -d --build
```

## 📡 Kanallar

Uygulama kanalsız gelir: [channels.json](https://github.com/mertskaplan/multitv/blob/main/channels.json) her dil için boş bir listedir. Onu doldurun, ayarlardan kendi yayınlarınızı ekleyin ya da kanal listesi sağlayan bir eklenti kurun. Böyle bir eklenti kuruluyken `channels.json` kullanılmaz.

[channels.example.json](https://github.com/mertskaplan/multitv/blob/main/channels.example.json) biçimi her dil için dört uydurma kanalla gösterir; gerekenleri kopyalayın. Her kanalda:

| Alan | Anlamı |
|---|---|
| `id` | Harf, rakam, `.`, `_` ve `-`; ilki harf, rakam ya da `_`. Bütün dillerde tek bir kanalı gösterir: bir kanalı birden çok listeye aynı `id` ve `src` ile yazın, aynı `id` değerini iki kanala vermeyin. Kayıtlı ve paylaşılmış düzenler onu kullanır; değiştirirseniz eskisini `formerIds` içine yazın. |
| `formerIds` | İsteğe bağlı: kanalın önceki `id` değerleri. Onları kullanan kayıtlı ve paylaşılmış düzenler kanalı yine bulur. |
| `name` | Görünen ad. |
| `names` | İsteğe bağlı: arayüz diline göre başka adlar, ör. `{ "en": "Al Jazeera" }`. |
| `src` | Adresler; önce m3u8, sonra YouTube (`youtube:VIDEO_ID` ya da YouTube bağlantısı) denenir. Biri açılmazsa diye alternatif ekleyin. |
| `youtubeFirst` | İsteğe bağlı: `true` ise YouTube adresleri m3u8 adreslerinden önce denenir. |
| `logo` | İsteğe bağlı: görselin adresi. |
| `group` | İsteğe bağlı süzgeç grubu: `news`, `sports`, `music`, `kids`, `entertainment`, `documentary`, `religious`. |

Değişiklikler sonraki sayfa açılışında görünür; hatalar günlüğe yazılır. Kanalı olan dil arama motorlarına açılır.

## 🧩 Eklentiler

`plugins/` içinde `plugin.json` dosyası olan her klasör bir eklentidir. Eklenen, güncellenen ve silinen eklentiler bir sonraki ziyarette en geç 5 saniye içinde fark edilir; yeniden başlatma gerekmez. Tek istisna: eklentinin sunucu dosyasının *içe aktardığı* bir dosyayı değiştirdikten sonra sunucuyu yeniden başlatın.

**Veri.** Eklenti yazdığı her şeyi kendi `data/` klasöründe (`dataDir`) tutar. Eklentiyi güncellemek için yeni dosyaları eskilerin üstüne kopyalayın; klasörü önce silmeyin, verisi de gider. Eklenti hiçbir zaman `data/` klasörüyle dağıtılmaz: ilk açılış için getirdiği içerik başka yerde durur. `plugins/` klasörüne 1000 numaralı kullanıcı yazabilmelidir. `data/` klasörlerini yedekleyin.

**Eklentiler sunucunun tüm yetkileriyle çalışır. Yalnızca güvendiğiniz eklentileri kurun.**

```json
{
  "id": "my-plugin", "name": "My plugin", "version": "1.0.0", "requires": "3.0",
  "description": "…", "author": "…",
  "server": "server.ts", "client": "client.ts", "sw": "sw.ts", "head": "head.html"
}
```

İlk dört alan zorunludur. Hatalı eklenti atlanır ve nedeni günlüğe yazılır. Tarayıcılar yalnızca `client` dosyasını ve eklentinin `public/` klasöründeki dosyaları `/plugins/<id>/…` adresinden okuyabilir.

**`server`** bir işlev dışa aktarır. İşlev bir bağlam alır (`id`, `config`, `dataDir`, `file`, `log`, `pages`, `channels`, `texts`, `pickLang`, `shared`, `admins`; bkz. [server/plugins.ts](https://github.com/mertskaplan/multitv/blob/main/server/plugins.ts)) ve şunlardan istediklerini içeren bir nesne döndürür:

| İşlev | Amacı |
|---|---|
| `channels(lang)` | Bir dilin kanalları; bir şey değişene kadar aynı diziyi, değişince yenisini döndürün: `[{ "id": "news", "name": "News", "logo": "/plugins/…", "group": "news", "src": ["https://…/live.m3u8", "youtube:VIDEO_ID"] }]`. `id` bütün dillerde tek bir kanaldır (yukarıdaki tabloya bakın). Kayıtlı düzenler onu kullanır, bu yüzden onu hiç değiştirmeyin. `logo`, `group`, `youtubeFirst` ve `names` (arayüz diline göre ad) isteğe bağlıdır; gruplar [shared/sources.ts](https://github.com/mertskaplan/multitv/blob/main/shared/sources.ts) içindedir. |
| `request(req, res, url)` | Her isteği önce görür. Yanıtladıysanız `true` döndürün. |
| `api(req, res, path)` | `/api/plugins/<id>/…` adreslerini yanıtlar. |
| `head({ lang, count })` | Duvar sayfalarının `<head>` bölümüne eklenecek HTML. |
| `schema({ lang, count })` | Uygulamanın yapısal verisine (schema.org/WebApplication) eklenecek alanlar, ör. `{ screenshot: ["https://…"] }`. |
| `robots()` | `/robots.txt` satırları. Dosya `/api/` adreslerini kapatır; orada görseli olan eklenti onları açar: `Allow: /api/plugins/<id>/…`. |
| `pages()` | Eklentinin, arama motorlarının dizine ekleyebileceği sayfaları: `[{ path, text }]`. `NOINDEX` bunu değiştirmez. |
| `wall(path)` | Başka hiçbir şeyin yanıtlamadığı bir adreste duvar, ör. `/tr/olimpiyatlar`: `{ lang, title, description, preset }`. Paylaşılan düzen gibi açılır. Sayfayı `pages()` içinde de bildirin. |
| `admin` | `/api/plugins/<id>/admin` adresinde yönetim sayfası: `{ title, path, client, css, badge(), views, actions }`. `path` verilirse (ör. `/notlar`) sayfa o adreste açılır. Parolayı uygulama sorar, ondan önce hiçbirini çağırmaz. `client` ve `css`, `public/` içindeki dosyalardır; betiğin varsayılan dışa aktarımı sayfayı çizer ve araçlarını (istekler, sıralama, kanal seçici) `/web/admin.ts` dosyasından alır. |
| `close()` | Eklenti silinince ve yeni sürümü başlamadan önce çağrılır. Zamanlayıcıları burada durdurun, kalanı burada yazın. |

**`client`** uygulamayı alan bir işlev dışa aktarır: `run(command)`, `state()`, `subscribe(listener)`, `resolve(entry)`, `lang()`, `toast(text, action)`, `addSection({ tab, title, render })` (`tab`: `layout`, `channels`, `presets` ya da varsayılan olan `general`; `title` yoksa düğmeleri sekmenin sonundaki sıraya katılır), `addPresetAction({ icon, label, run })` (her kayıtlı düzenin yanına düğme), `addLink({ label, href, render })` (`render(el)` varsa sayfa ayarların içinde açılır), `addTool({ icon, label, run })`, `report(name, data)` ile `onReport(listener)` (sayfada olanları duyurur ve dinler, ör. saymak için), `addOwnNote(note)` (kendi yayınını ekleme formunun altına bir cümle) ve diğerleri; bkz. [web/app.ts](https://github.com/mertskaplan/multitv/blob/main/web/app.ts) içindeki `PluginApi`. Komutlar [shared/commands.ts](https://github.com/mertskaplan/multitv/blob/main/shared/commands.ts) içindedir. Uygulamanın dosyalarını adresiyle içe aktarabilir, ör. `/web/dom.ts`. Pencereler, düğmeler ve form öğeleri [DESIGN.md](https://github.com/mertskaplan/multitv/blob/main/DESIGN.md) kurallarına uyar. `icon`, uygulamanın bir simgesinin adı ya da eklentinin kendi `{ d: '…' }` simgesidir (24×24 SVG çizgi çiziminin yolu).

Eklenti kendi metinlerini (bütün diller) ve simgelerini kendisi getirir; uygulama belirli bir eklentiye ait hiçbir şey tutmaz.

Tüm eklentilerin **`sw`** dosyaları `/sw.js` altında birleştirilir; kaydını eklenti kendisi yapar. **`head`** her sayfanın `<head>` bölümüne eklenir.

## 💻 Geliştirme

Node.js TypeScript dosyalarını doğrudan çalıştırır; derleme adımı yoktur. Bazı Linux dağıtımlarının Node.js paketi TypeScript desteği içermediği için Docker kullanın: `docker compose up -d --build` değişikliklerinizi çalıştırır. Göndermeden önce [CONTRIBUTING.md](https://github.com/mertskaplan/multitv/blob/main/CONTRIBUTING.md) dosyasına bakın.

### Yeni dil ekleme

1. `web/i18n/en.json` dosyasını `web/i18n/{kod}.json` adıyla (iki harfli kod) kopyalayın ve değerleri çevirin. Bütün anahtarlar ve `{yer tutucular}` kalmalıdır; `dir` değeri `ltr` ya da `rtl` olur.
2. Bayrağı `web/img/flags/{kod}.svg` olarak ekleyin.
3. Kodu `channels.json` dosyasına boş listeyle, `channels.example.json` dosyasına dört uydurma kanalla ekleyin.
4. Kodu `.env.example` içindeki listeye ekleyin, iki README dosyasındaki dil sayısını düzeltin.

## 📄 Lisans

[AGPL-3.0](https://github.com/mertskaplan/multitv/blob/main/LICENSE) ve [eklenti istisnası](https://github.com/mertskaplan/multitv/blob/main/PLUGIN-EXCEPTION.md): eklentiler istenen lisansla dağıtılabilir. "Multi TV" adı ve logosu lisansın kapsamında değildir. [hls.js](https://github.com/video-dev/hls.js) Apache-2.0 ile, bayrakların çoğu [MIT ile](https://github.com/mertskaplan/multitv/blob/main/web/img/flags/LICENSE) lisanslanmıştır.

Geliştirici: [Mert S. Kaplan](https://mertskaplan.com)

## ☕ Destek

Özgür yazılımların da giderleri vardır. Multi TV gibi projelerin reklamsız ve herkese açık kalmasına [Kreosus](https://kreosus.com/mertskaplan) üzerinden destek olabilirsiniz.
