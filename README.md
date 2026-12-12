# Akční task list do dílny

Extrémně jednoduchý, čistý seznam úkolů navržený pro práci v dílně — velké čitelné písmo, snadné odškrtávání na mobilu a 100% offline provoz (PWA).

## Funkce

- **Čistá obrazovka:** Velké písmo (přepínatelné *Normální / Velké / Extra*), světlý i tmavý režim.
- **Další úkol na řadě:** První neodškrtnutý úkol je jemně zvýrazněn, hotové zůstávají přeškrtnuté na svém místě.
- **Rychlé vkládání:** Vložení víceřádkového textu ze schránky přidá každý řádek jako samostatný úkol.
- **Úpravy jen na PC:** Na počítači se po najetí myší na řádek zobrazí úprava textu, posun ↑/↓, přetažení a smazání; na mobilu zůstává obrazovka čistá jen pro odškrtávání.
- **Přenos z PC na mobil:** Tlačítko *Na mobil* vygeneruje QR kód (zcela offline) a odkaz pro jednorázový přenos seznamu.
- **Nezhasínat displej:** Přepínač Wake Lock udrží obrazovku telefonu rozsvícenou na ponku.
- **Offline PWA:** Service Worker uloží aplikaci do mezipaměti prohlížeče — funguje z plochy telefonu i v dílně bez signálu.

## Publikování zdarma na GitHub Pages

1. Vytvoř nový repozitář na GitHubu (např. `task-list`).
2. V terminálu ve složce projektu spusť:
   ```bash
   git init
   git add .
   git commit -m "Akční task list do dílny"
   git branch -M main
   git remote add origin https://github.com/<tvoje-jmeno>/<nazev-repo>.git
   git push -u origin main
   ```
3. Na GitHubu otevři **Settings → Pages**.
4. V sekci **Build and deployment** vyber **Source: Deploy from a branch**, větev `main` a složku `/ (root)`, pak klikni na **Save**.
5. Za cca minutu bude aplikace dostupná na `https://<tvoje-jmeno>.github.io/<nazev-repo>/`.

## Přidání na plochu telefonu

- **Android (Chrome):** Otevři URL → menu `⋮` → *Přidat na plochu* / *Nainstalovat aplikaci*.
- **iPhone (Safari):** Otevři URL → tlačítko *Sdílet* → *Přidat na plochu*.
