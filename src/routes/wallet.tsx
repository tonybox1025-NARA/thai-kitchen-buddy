import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Heart, Loader2, Gift, Cake, Home, MessageCircle, Check, UserPlus } from "lucide-react";
import { walletToken, LINE_LIFF_ID, LINE_OA_ADD_FRIEND_URL } from "@/lib/wallet";

export const Route = createFileRoute("/wallet")({
  component: WalletRoute,
  head: () => ({
    meta: [
      { title: "LONMOH · สมาชิก" },
      { name: "viewport", content: "width=device-width, initial-scale=1, maximum-scale=1" },
    ],
  }),
});

type Member = {
  id: string;
  full_name: string;
  nickname: string | null;
  current_points: number;
  member_level: string | null;
  member_group_en: string | null;
  birthday: string | null;
  phone: string | null;
  created_at: string | null;
  line_user_id: string | null;
};
type LedgerRow = {
  id: string;
  type: string;
  points: number;
  balance_after: number;
  description: string | null;
  created_at: string;
};

type Lang = "th" | "en";
const STR = {
  th: {
    title: "สมาชิก LONMOH", subtitle: "บัตรสมาชิกดิจิทัลของคุณ",
    points: "แต้มสะสม", pts: "แต้ม", member: "สมาชิกทั่วไป", since: "สมาชิกตั้งแต่",
    perks: "รับสิทธิพิเศษเพิ่ม", perksHint: "เพิ่มชื่อและวันเกิด รับส่วนลดวันเกิดและข่าวโปรโมชัน (ไม่บังคับ)",
    addInfo: "เพิ่มข้อมูล", name: "ชื่อ", namePh: "ชื่อของคุณ", birthday: "วันเกิด", cancel: "ยกเลิก", save: "บันทึก",
    promos: "โปรโมชัน", noPromos: "ยังไม่มีโปรโมชันในขณะนี้ กลับมาดูใหม่เร็วๆ นี้ 🎉",
    history: "ประวัติแต้ม", noHistory: "ยังไม่มีประวัติแต้ม",
    lineTitle: "เชื่อมต่อ LINE", lineHint: "เก็บแต้มข้ามเครื่องและรับข่าวสารโปรโมชัน", lineBtn: "เชื่อมต่อ",
    lineConnected: "เชื่อมต่อ LINE แล้ว", lineConnecting: "กำลังเชื่อมต่อ…", lineFail: "เชื่อมต่อ LINE ไม่สำเร็จ",
    existing: "มีสมาชิกอยู่แล้ว?", phone: "เบอร์โทรสมาชิก", linkPhone: "เชื่อมสมาชิก",
    addFriend: "เพิ่มเพื่อน LONMOH", addFriendHint: "รับข่าวสาร โปรโมชัน และเปิดบัตรสมาชิกผ่าน LINE ได้ง่ายๆ", addFriendBtn: "เพิ่มเพื่อน",
    home: "เพิ่มหน้านี้ไปที่หน้าจอหลักเพื่อเปิดบัตรสมาชิกได้ง่ายๆ", loading: "กำลังโหลด…", loadFail: "โหลดไม่สำเร็จ",
    locale: "th-TH",
  },
  en: {
    title: "LONMOH Member", subtitle: "Your digital membership card",
    points: "Points", pts: "points", member: "Member", since: "Member since",
    perks: "Get extra perks", perksHint: "Add your name and birthday for a birthday discount and promo news (optional)",
    addInfo: "Add details", name: "Name", namePh: "Your name", birthday: "Birthday", cancel: "Cancel", save: "Save",
    promos: "Promotions", noPromos: "No promotions right now — check back soon 🎉",
    history: "Point history", noHistory: "No point history yet",
    lineTitle: "Connect LINE", lineHint: "Keep your points across devices and get promo news", lineBtn: "Connect",
    lineConnected: "LINE connected", lineConnecting: "Connecting…", lineFail: "Couldn’t connect LINE",
    existing: "Already a member?", phone: "Membership phone number", linkPhone: "Link membership",
    addFriend: "Add LONMOH on LINE", addFriendHint: "Get news and promotions, and open your membership card easily from LINE", addFriendBtn: "Add friend",
    home: "Add this page to your home screen for quick access", loading: "Loading…", loadFail: "Couldn’t load",
    locale: "en-GB",
  },
} as const;

const isNamed = (m: Member) => !!m.full_name && m.full_name !== "Guest Member";

// Load the LINE LIFF SDK on demand (public wallet page — external scripts are fine).
async function loadLiff(): Promise<any> {
  const w = window as any;
  if (w.liff) return w.liff;
  await new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://static.line-scdn.net/liff/edge/2/sdk.js";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("LIFF SDK failed to load"));
    document.head.appendChild(s);
  });
  return (window as any).liff;
}

// LINE ID tokens are short-lived and the LIFF SDK caches the one from the last
// login without refreshing it. Decoding `exp` lets us skip verifying a stale
// token (which would make LINE return "IdToken expired") and re-login instead.
function idTokenExpired(token: string | null | undefined): boolean {
  if (!token) return true;
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return !payload.exp || payload.exp * 1000 < Date.now() + 10_000;
  } catch {
    return true;
  }
}

// Table QR visitors get a one-button add-friend screen instead of the wallet.
// Only same-site table menu paths are accepted as the return address.
const MENU_PATH = /^\/menu\/[A-Za-z0-9%_.~-]+(\?[A-Za-z0-9%_.~&=-]*)?$/;

function menuPathFromUrl(): string | null {
  const query = new URLSearchParams(window.location.search);
  // LIFF first lands on the endpoint with the original query inside liff.state.
  const state = new URLSearchParams((query.get("liff.state") ?? "").replace(/^[^?]*\?/, ""));
  const back = query.get("back") ?? state.get("back");
  return back && MENU_PATH.test(back) ? back : null;
}

function WalletRoute() {
  const [back, setBack] = useState<string | null | undefined>(undefined);
  useEffect(() => setBack(menuPathFromUrl()), []);
  if (back === undefined) return null;
  // join=1 is the signup banner on the menu; without it this is the add-friend step.
  const query = new URLSearchParams(window.location.search);
  const join = `${query.get("join") ?? ""}${query.get("liff.state") ?? ""}`;
  return back ? <LineGate back={back} join={join === "1" || join.includes("join=1")} /> : <WalletPage />;
}

function LineGate({ back, join }: { back: string; join: boolean }) {
  const inLine = /\bLine\//i.test(navigator.userAgent);
  const toMenu = () => window.location.replace(`${back}${back.includes("?") ? "&" : "?"}lg=1`);

  // The customer taps "Add Friend" once. Inside the LINE app the popup then opens
  // by itself and the menu follows, so they never face the same button twice.
  const addedKey = `lonmoh:line-add-tapped:${back.split("?")[0]}`;
  const [tapped, setTapped] = useState(() => {
    try { return Date.now() - Number(localStorage.getItem(addedKey) ?? 0) < 3 * 60 * 60 * 1000; } catch { return false; }
  });
  const [busy, setBusy] = useState(inLine);
  // Signup form, only when the customer asks for it from the menu banner.
  const [form, setForm] = useState<{ idToken: string } | null>(null);
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [birthday, setBirthday] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Hides the signup banner on this phone.
  const rememberMember = () => { try { localStorage.setItem("lonmoh:member", "1"); } catch { /* ignore */ } };

  const register = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (!form) return;
    setSaving(true);
    setFormError(null);
    const res = await fetch("/api/public/wallet-register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id_token: form.idToken, full_name: fullName, phone, birthday: birthday || undefined }),
    }).catch(() => null);
    if (res?.ok) { rememberMember(); return toMenu(); }
    const data = await res?.json().catch(() => null);
    setFormError(data?.error ?? "ลองใหม่อีกครั้ง / Please try again");
    setSaving(false);
  };

  useEffect(() => {
    if (!inLine) return;
    void (async () => {
      let signupToken: string | null = null;
      try {
        const liff = await loadLiff();
        await liff.init({ liffId: LINE_LIFF_ID });
        // A table QR opened in LINE's own browser is not the LIFF app yet.
        if (!liff.isInClient()) { setBusy(false); return; }
        if (liff.isLoggedIn()) {
          const idToken = liff.getIDToken();
          if (idToken && !idTokenExpired(idToken)) {
            const res = await fetch("/api/public/wallet-line", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ guest_token: walletToken(), id_token: idToken }),
            }).catch(() => null);
            const data = res?.ok ? await res.json().catch(() => null) : null;
            if (data?.member?.phone) rememberMember();
            else if (data?.member) signupToken = idToken;
          }
        }
        if (join && signupToken) { setForm({ idToken: signupToken }); return; }
        const friend = join || await liff.getFriendship().then((f: any) => !!f.friendFlag).catch(() => false);
        // Opening the line.me add-friend URL would close this page, so use the popup.
        if (!friend) await liff.requestFriendship();
      } catch (error) {
        console.error("LINE add friend failed", error);
      }
      toMenu();
    })();
  }, []);

  const addFriend = () => {
    if (join) { window.location.href = `https://liff.line.me/${LINE_LIFF_ID}?join=1&back=${encodeURIComponent(back)}`; return; }
    try { localStorage.setItem(addedKey, String(Date.now())); } catch { /* ignore */ }
    // Delay the button swap so it does not flash before LINE opens.
    window.setTimeout(() => setTapped(true), 800);
    window.location.href = `https://liff.line.me/${LINE_LIFF_ID}?back=${encodeURIComponent(back)}`;
  };

  if (form) {
    return (
      <div className="min-h-dvh grid place-items-center bg-[#FFF6EE] p-6">
        <form onSubmit={register} className="w-full max-w-xs space-y-3 rounded-[2rem] bg-white px-6 pb-6 pt-8 shadow-xl shadow-[#D65527]/10">
          <img src="/icon-512.png" alt="LONMOH" className="mx-auto h-24 w-24 rounded-full object-cover" />
          <h1 className="text-center text-xl font-black text-[#D65527]">สมัครสมาชิก / Join</h1>
          <div><Label htmlFor="gate-name">ชื่อ / Name</Label>
            <Input id="gate-name" required minLength={2} autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} /></div>
          <div><Label htmlFor="gate-phone">เบอร์โทร / Phone</Label>
            <Input id="gate-phone" required type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
          <div><Label htmlFor="gate-birthday">วันเกิด / Birthday (ไม่บังคับ)</Label>
            <Input id="gate-birthday" type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} /></div>
          {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
          <button type="submit" disabled={saving} className="flex h-12 w-full items-center justify-center rounded-full bg-[#D65527] text-base font-bold text-white disabled:opacity-60">
            {saving ? <Loader2 className="h-5 w-5 animate-spin" /> : "สมัครสมาชิก / Join"}
          </button>
          <p className="text-center text-[11px] text-muted-foreground">ร้านเก็บข้อมูลนี้และบัญชี LINE เพื่อระบบสมาชิก</p>
          <button type="button" onClick={toMenu} className="h-10 w-full text-sm text-muted-foreground underline underline-offset-4">
            ข้าม / Skip
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="relative min-h-dvh grid place-items-center overflow-hidden bg-[#FFF6EE] p-6">
      <div aria-hidden className="absolute -top-24 -right-20 h-72 w-72 rounded-full bg-[#D65527]/10" />
      <div aria-hidden className="absolute -bottom-28 -left-24 h-80 w-80 rounded-full bg-[#D65527]/10" />
      <div aria-hidden className="absolute bottom-24 -right-10 h-28 w-28 rounded-full bg-[#06C755]/10" />

      <div className="relative w-full max-w-xs rounded-[2rem] bg-white px-6 pb-6 pt-8 text-center shadow-xl shadow-[#D65527]/10">
        <img src="/icon-512.png" alt="LONMOH" className="mx-auto h-40 w-40 rounded-full border-4 border-[#D65527]/20 object-cover" />
        <h1 className="mt-4 text-4xl font-black tracking-wider text-[#D65527]">LONMOH</h1>
        <div aria-hidden className="mx-auto mt-3 h-1 w-12 rounded-full bg-[#D65527]/40" />
        {busy ? (
          <Loader2 className="mx-auto mt-7 h-10 w-10 animate-spin text-[#06C755]" />
        ) : tapped && !join ? (
          <button type="button" onClick={toMenu}
            className="mt-7 flex h-14 w-full items-center justify-center rounded-full bg-[#D65527] text-lg font-bold text-white shadow-lg shadow-[#D65527]/30 active:scale-[0.97]">
            สั่งอาหาร / Order
          </button>
        ) : (
          <button type="button" onClick={addFriend}
            className="mt-7 flex h-14 w-full items-center justify-center gap-2 rounded-full bg-[#06C755] text-lg font-bold text-white shadow-lg shadow-[#06C755]/30 transition-transform active:scale-[0.97]">
            <MessageCircle className="h-6 w-6 fill-white" />
            {join ? "สมัครผ่าน LINE" : "Add Friend LINE"}
          </button>
        )}
        {(busy || join || !tapped) && (
          <button type="button" onClick={toMenu} className="mt-3 h-10 px-4 text-sm text-muted-foreground underline underline-offset-4">
            ข้าม / Skip
          </button>
        )}
      </div>
    </div>
  );
}

function WalletPage() {
  const [lang, setLang] = useState<Lang>("th");
  const s = STR[lang];

  const [member, setMember] = useState<Member | null>(null);
  const [history, setHistory] = useState<LedgerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [name, setName] = useState("");
  const [birthday, setBirthday] = useState("");
  const [saving, setSaving] = useState(false);
  const [lineBusy, setLineBusy] = useState(false);
  const [phone, setPhone] = useState("");
  const [phoneBusy, setPhoneBusy] = useState(false);

  useEffect(() => {
    const saved = typeof window !== "undefined" ? (localStorage.getItem("lonmoh_wallet_lang") as Lang | null) : null;
    if (saved === "th" || saved === "en") setLang(saved);
  }, []);
  const pickLang = (l: Lang) => { setLang(l); try { localStorage.setItem("lonmoh_wallet_lang", l); } catch { /* ignore */ } };

  const load = async (profile?: { full_name?: string; birthday?: string }) => {
    const res = await fetch("/api/public/wallet", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ guest_token: walletToken(), profile }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) { setError(data?.error?.formErrors?.join(" ") ?? data?.error ?? STR.th.loadFail); return null; }
    setMember(data.member as Member);
    setHistory((data.history ?? []) as LedgerRow[]);
    return data.member as Member;
  };

  useEffect(() => {
    setLoading(true);
    void load()
      .then((m) => { if (m && !m.line_user_id) void initLiff(); }) // only auto-link if not already linked
      .finally(() => setLoading(false));
  }, []);

  // Send a verified LINE ID token to link this wallet to the customer's LINE id.
  // `silent` is used for the automatic on-load attempt: a background failure (e.g.
  // a race) shouldn't flash a scary error banner — only the explicit tap should.
  const linkLine = async (idToken: string, silent = false) => {
    const res = await fetch("/api/public/wallet-line", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ guest_token: walletToken(), id_token: idToken }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok) { setMember(data.member as Member); setHistory((data.history ?? []) as LedgerRow[]); }
    else if (!silent) setError(data?.error ?? STR.th.lineFail);
  };

  // On load: if the user just returned from the LINE login redirect with a FRESH
  // token, link automatically. If the cached token is expired we do nothing (no
  // error) — the wallet already loaded the right member by device token, and the
  // customer can tap Connect to refresh. This avoids the "token expired" banner
  // that used to appear on every revisit.
  const initLiff = async () => {
    try {
      const liff = await loadLiff();
      await liff.init({ liffId: LINE_LIFF_ID });
      if (liff.isLoggedIn()) {
        const idToken = liff.getIDToken();
        if (idToken && !idTokenExpired(idToken)) await linkLine(idToken, true);
      }
    } catch { /* LINE is optional — ignore init failures */ }
  };

  const connectLine = async () => {
    setLineBusy(true);
    try {
      const liff = await loadLiff();
      await liff.init({ liffId: LINE_LIFF_ID });

      // Already logged in with a fresh token (e.g. inside the LINE app, or a
      // browser that kept the session) → link straight away.
      const idToken = liff.isLoggedIn() ? liff.getIDToken() : null;
      if (liff.isLoggedIn() && !idTokenExpired(idToken)) { await linkLine(idToken as string); return; }

      // iOS home-screen (standalone) apps can't complete a web OAuth round-trip —
      // the LINE callback lands in Safari, not back in the installed app, so
      // liff.login() would loop forever showing "Connect". Detect that case and
      // hand off to the LINE app itself, where login is automatic and reliable.
      const inLineApp = typeof liff.isInClient === "function" && liff.isInClient();
      const isStandalone =
        (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
        (window.navigator as any).standalone === true;
      if (!inLineApp && isStandalone) {
        window.location.href = `https://liff.line.me/${LINE_LIFF_ID}`;
        return;
      }

      // Normal browser (Safari/Chrome tab) or inside LINE → web login works.
      liff.login();
    } catch (e: any) {
      setError(e?.message ?? s.lineFail);
    } finally {
      setLineBusy(false);
    }
  };

  const saveProfile = async () => {
    if (!name.trim() && !birthday) { setEditOpen(false); return; }
    setSaving(true);
    const profile: { full_name?: string; birthday?: string } = {};
    if (name.trim()) profile.full_name = name.trim();
    if (birthday) profile.birthday = birthday;
    await load(profile);
    setSaving(false); setEditOpen(false); setName(""); setBirthday("");
  };

  const linkExistingMember = async () => {
    if (!phone.trim()) return;
    setPhoneBusy(true); setError(null);
    try {
      const res = await fetch("/api/public/wallet-phone", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guest_token: walletToken(), phone }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? s.loadFail);
      setMember(data.member as Member); setHistory((data.history ?? []) as LedgerRow[]); setPhone("");
    } catch (e: any) { setError(e?.message ?? s.loadFail); }
    finally { setPhoneBusy(false); }
  };

  const LangToggle = () => (
    <div className="inline-flex rounded-full border bg-white/70 p-0.5 text-xs">
      {(["th", "en"] as Lang[]).map((l) => (
        <button key={l} onClick={() => pickLang(l)}
          className={`px-3 py-1 rounded-full font-semibold transition-colors ${lang === l ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>
          {l === "th" ? "ไทย" : "EN"}
        </button>
      ))}
    </div>
  );

  if (loading) {
    return (
      <div className="min-h-dvh grid place-items-center bg-gradient-to-br from-amber-50 to-teal-50 p-4">
        <div className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {s.loading}</div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-gradient-to-br from-amber-50 via-white to-teal-50 p-4">
      <div className="mx-auto max-w-md pt-6 pb-16 space-y-4">
        <div className="flex justify-end"><LangToggle /></div>
        <div className="text-center">
          <div className="mx-auto h-14 w-14 rounded-2xl bg-primary text-primary-foreground grid place-items-center shadow">
            <Heart className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-2xl font-black">{s.title}</h1>
          <p className="text-sm text-muted-foreground">{s.subtitle}</p>
        </div>

        {error && (
          <Card className="border-destructive/40 bg-destructive/5"><CardContent className="p-4 text-sm text-destructive">{error}</CardContent></Card>
        )}

        {/* Points */}
        <Card>
          <CardContent className="p-5">
            <div className="rounded-2xl bg-amber-100 p-6 text-center">
              <div className="text-xs font-semibold uppercase tracking-wide text-amber-700">{s.points}</div>
              <div className="mt-1 text-6xl font-black text-amber-700 tabular-nums">{Number(member?.current_points ?? 0).toLocaleString()}</div>
              <div className="text-sm text-amber-700">{s.pts}</div>
            </div>
            <div className="mt-4 flex items-center justify-between">
              <div className="min-w-0">
                <div className="font-semibold truncate">{member && isNamed(member) ? member.full_name : s.member}</div>
                {member?.created_at && (
                  <div className="text-xs text-muted-foreground">{s.since} {new Date(member.created_at).toLocaleDateString(s.locale, { timeZone: "Asia/Bangkok" })}</div>
                )}
              </div>
              {member?.member_level && member.member_level !== "-" && <Badge>{member.member_level}</Badge>}
            </div>
          </CardContent>
        </Card>

        {/* Progressive profile */}
        {member && (!isNamed(member) || !member.birthday) && (
          <Card className="border-primary/30 bg-primary/5">
            <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><Cake className="h-4 w-4 text-primary" />{s.perks}</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {!editOpen ? (
                <>
                  <p className="text-sm text-muted-foreground">{s.perksHint}</p>
                  <Button className="w-full" onClick={() => { setEditOpen(true); setName(isNamed(member) ? member.full_name : ""); setBirthday(member.birthday ?? ""); }}>{s.addInfo}</Button>
                </>
              ) : (
                <>
                  <div><Label className="text-xs">{s.name}</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={s.namePh} /></div>
                  <div><Label className="text-xs">{s.birthday}</Label><Input type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} /></div>
                  <div className="flex gap-2">
                    <Button variant="outline" className="flex-1" onClick={() => setEditOpen(false)} disabled={saving}>{s.cancel}</Button>
                    <Button className="flex-1" onClick={saveProfile} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : s.save}</Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        )}

        {/* Promotions */}
        <Card>
          <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><Gift className="h-4 w-4 text-primary" />{s.promos}</CardTitle></CardHeader>
          <CardContent><p className="text-sm text-muted-foreground">{s.noPromos}</p></CardContent>
        </Card>

        {/* Point history */}
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">{s.history}</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {history.length === 0 ? (
              <p className="text-sm text-muted-foreground">{s.noHistory}</p>
            ) : history.map((row) => (
              <div key={row.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                <div className="min-w-0">
                  <div className="text-sm truncate">{row.description ?? row.type}</div>
                  <div className="text-xs text-muted-foreground">{new Date(row.created_at).toLocaleDateString(s.locale, { timeZone: "Asia/Bangkok" })}</div>
                </div>
                <div className={`font-bold tabular-nums ${row.points >= 0 ? "text-green-700" : "text-red-600"}`}>
                  {row.points >= 0 ? "+" : ""}{Number(row.points ?? 0).toLocaleString()}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* LINE connect */}
        <Card className={member?.line_user_id ? "border-green-300 bg-green-50" : "border-dashed"}>
          <CardContent className="p-4 flex items-center gap-3">
            <MessageCircle className="h-5 w-5 text-green-600 flex-none" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{member?.line_user_id ? s.lineConnected : s.lineTitle}</div>
              {!member?.line_user_id && <div className="text-xs text-muted-foreground">{s.lineHint}</div>}
            </div>
            {member?.line_user_id
              ? <Check className="h-5 w-5 text-green-600 flex-none" />
              : <Button size="sm" onClick={connectLine} disabled={lineBusy}>{lineBusy ? s.lineConnecting : s.lineBtn}</Button>}
          </CardContent>
        </Card>

        {member?.line_user_id && !member?.phone && (
          <Card className="border-dashed">
            <CardHeader className="pb-2"><CardTitle className="text-base">{s.existing}</CardTitle></CardHeader>
            <CardContent className="flex gap-2">
              <Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={s.phone} />
              <Button onClick={linkExistingMember} disabled={phoneBusy || !phone.trim()}>
                {phoneBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : s.linkPhone}
              </Button>
            </CardContent>
          </Card>
        )}

        {member?.line_user_id && (
          <Card className="border-green-300 bg-green-50/70">
            <CardContent className="p-4 flex items-center gap-3">
              <UserPlus className="h-5 w-5 text-green-600 flex-none" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{s.addFriend}</div>
                <div className="text-xs text-muted-foreground">{s.addFriendHint}</div>
              </div>
              <Button size="sm" asChild>
                <a href={LINE_OA_ADD_FRIEND_URL}>{s.addFriendBtn}</a>
              </Button>
            </CardContent>
          </Card>
        )}

        <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
          <Home className="h-3.5 w-3.5" /> {s.home}
        </p>
      </div>
    </div>
  );
}
