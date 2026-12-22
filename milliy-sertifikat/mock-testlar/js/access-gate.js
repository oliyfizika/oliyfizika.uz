// Ruxsat tekshiruvi: test yechish uchun saytga kirgan bo'lish shart (ism profildan olinadi).
// config.js -> REQUIRE_MOCK_ACCESS=true bo'lsa, qo'shimcha ravishda Firestore
// users/{uid}.mockTestsAccess === true ham tekshiriladi (video/PDF tizimidagi bilan bir xil).
// 'milliy-sertifikat' bo'limi admini bayroqsiz ham kiradi (firestore.rules → msCanTake()).
// reason "access" bilan session ham qaytadi: qatnashgan testlar natijasi ruxsatsiz ham ko'rinadi.
import { REQUIRE_MOCK_ACCESS } from "./config.js";
import { getSession } from "./session.js";

const isMsAdmin = (p) => p?.role === "admin"
  && (p.adminRole === "owner" || !("adminSections" in p) || (Array.isArray(p.adminSections) && p.adminSections.includes("milliy-sertifikat")));

export async function checkMockAccess() {
  try {
    const session = await getSession();
    if (!session.user) return { allowed: false, reason: "login" };
    if (REQUIRE_MOCK_ACCESS && session.profileError) return { allowed: false, reason: "error" };
    if (REQUIRE_MOCK_ACCESS && session.profile?.mockTestsAccess !== true && !isMsAdmin(session.profile)) return { allowed: false, reason: "access", session };
    return { allowed: true, session };
  } catch (error) {
    console.error("Mock test ruxsatini tekshirib bo‘lmadi:", error);
    return { allowed: false, reason: "error" };
  }
}
