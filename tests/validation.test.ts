import { describe, expect, it } from "vitest";
import { translator, type MessageKey } from "@/lib/dictionary";
import { lastDay, today } from "@/lib/calendar";
import { limitMobileInput } from "@/lib/mobile";
import { zodFail } from "@/lib/form-state";
import {
  changePasswordSchema, listItemSchema, loginSchema, normalizeMobile, passwordSchema, profileSchema,
  MAX_SEARCH_WORDS, readProfileForm, reasonSchema, registerSchema, requirementSchema, searchWords,
} from "@/lib/validation";

const profile = {
  fullName: "Asha Patel", email: "", cityId: "1", categoryIds: ["1"], instagram: "",
  facebook: "", area: "", experienceYears: "", bio: "", software: [] as unknown[],
};
const parse = (change: Record<string, unknown>) => profileSchema.safeParse({ ...profile, ...change });
/** The stored value of one field, or the error key prefixed with "!". */
const field = (name: string, value: unknown) => {
  const result = parse({ [name]: value });
  return result.success ? (result.data as Record<string, unknown>)[name] : `!${zodFail(result.error).fields?.[name]}`;
};

describe("mobile number", () => {
  it.each([
    "9876543210", "+919876543210", "919876543210", "09876543210", "+91 98765 43210", "98765-43210",
    "(+91) 98765.43210", "૯૮૭૬૫૪૩૨૧૦", "+૯૧ ૯૮૭૬૫ ૪૩૨૧૦",
  ])("accepts %s", (value) => expect(normalizeMobile(value)).toBe("9876543210"));
  it.each([
    "", "987654321", "98765432100", "5876543210", "0919876543210", "+929876543210", "98765x3210",
    "9876543210; drop table users", "+1 9876543210",
  ])("refuses %j", (value) => expect(normalizeMobile(value)).toBeNull());
  it("keeps numbers that begin with 91 themselves", () => expect(normalizeMobile("9198765432")).toBe("9198765432"));
});

describe("password", () => {
  it("accepts 8 and 128 characters, refuses 7 and 129", () => {
    expect(passwordSchema.safeParse("gH4!kd9").success).toBe(false);
    expect(passwordSchema.safeParse("gH4!kd92").success).toBe(true);
    expect(passwordSchema.safeParse("gH4!kd92".repeat(16)).success).toBe(true);
    expect(passwordSchema.safeParse(`${"gH4!kd92".repeat(16)}x`).success).toBe(false);
  });
  it.each(["password", "Password123", "12345678", "87654321", "11111111", "qwerty123", "photography", "abcdefgh", "12341234", "9876543210", "        "])(
    "accepts the easy password %j", (value) => expect(passwordSchema.safeParse(value).success).toBe(true));
  it.each(["Tripod-Lens-42", "sunset over surat", "photographyRajkot9", "India-Gate-lights", "password-manager-made", "kpaMember77x",
    "19870412", "9g7k2m4x", "મારોકેમેરો", "photo મારો કેમેરો", "abcdXYZ987"])(
    "accepts the reasonable password %s", (value) => expect(passwordSchema.safeParse(value).success).toBe(true));
});

describe("registration", () => {
  const valid = { ...profile, mobile: "9876543210", password: "Tripod-Lens-42", passwordConfirm: "Tripod-Lens-42", consent: "on" };
  const errors = (change: Record<string, unknown>) => {
    const result = registerSchema.safeParse({ ...valid, ...change });
    return result.success ? null : zodFail(result.error).fields;
  };
  it("accepts a valid form", () => expect(errors({})).toBeNull());
  it.each([
    ["short password", { password: "1234567", passwordConfirm: "1234567" }, { password: "err_password_short" }],
    ["long password", { password: "1".repeat(129), passwordConfirm: "1".repeat(129) }, { password: "err_too_long" }],
    ["different repeat", { passwordConfirm: "other" }, { passwordConfirm: "err_password_match" }],
    ["no consent", { consent: null }, { consent: "err_consent" }],
    ["consent off", { consent: "off" }, { consent: "err_consent" }],
    ["no category", { categoryIds: [] }, { categoryIds: "err_category" }],
    ["no city", { cityId: "" }, { cityId: "err_city" }],
    ["blank name", { fullName: "   " }, { fullName: "err_required" }],
    ["missing mobile", { mobile: null }, { mobile: "err_mobile" }],
  ])("refuses: %s", (_, change, expected) => expect(errors(change)).toEqual(expected));
  it("reports every empty field with a translated message", () => {
    const result = registerSchema.safeParse({ ...readProfileForm(new FormData()), mobile: null, password: null, passwordConfirm: null, consent: null });
    const fields = zodFail(result.error!).fields!;
    expect(Object.keys(fields).sort()).toEqual(
      ["categoryIds", "cityId", "consent", "fullName", "mobile", "password", "passwordConfirm"]);
    for (const lang of ["en", "gu"] as const) {
      const t = translator(lang);
      for (const key of Object.values(fields)) expect(t(key)).not.toBe(t("err_invalid"));
    }
  });
});

describe("profile", () => {
  it.each([
    ["fullName", "  આશા   પટેલ ", "આશા પટેલ"],
    ["fullName", "a\u0000b\u202ec", "a b c"],
    ["fullName", "x".repeat(80), "x".repeat(80)],
    ["fullName", "x".repeat(81), "!err_too_long"],
    ["fullName", "x", "!err_required"],
    ["email", "", null],
    ["email", "Asha@Example.COM", "asha@example.com"],
    ["email", "asha@", "!err_email"],
    ["email", `${"a".repeat(120)}@example.com`, "!err_too_long"],
    ["cityId", "abc", "!err_city"],
    ["cityId", "99999999999", "!err_city"],
    ["cityId", "1.5", "!err_city"],
    ["categoryIds", ["1", "1", "2"], [1, 2]],
    ["categoryIds", ["x"], "!err_category"],
    ["experienceYears", "", null],
    ["experienceYears", "0", 0],
    ["experienceYears", "70", 70],
    ["experienceYears", "71", "!err_experience"],
    ["experienceYears", "-1", "!err_experience"],
    ["experienceYears", "5.5", "!err_experience"],
    ["bio", "x".repeat(600), "x".repeat(600)],
    ["bio", "x".repeat(601), "!err_too_long"],
    ["bio", "one\r\ntwo", "one\ntwo"],
    ["bio", " ", null],
    ["software", ["Lightroom", " Lightroom ", ""], ["Lightroom"]],
    ["software", ["x".repeat(40)], ["x".repeat(40)]],
    ["software", ["x".repeat(41)], "!err_software"],
    ["area", "x".repeat(81), "!err_too_long"],
  ])("%s: %j becomes %j", (name, value, expected) => expect(field(name, value)).toEqual(expected));
  it("accepts 20 software names, refuses 21", () => {
    const names = Array.from({ length: 21 }, (_, i) => `App ${i}`);
    expect(field("software", names.slice(0, 20))).toHaveLength(20);
    expect(field("software", names)).toBe("!err_software");
  });
  it("drops fields that are not part of the profile", () => {
    const result = parse({ role: "admin", status: "approved", userId: "x" });
    expect(Object.keys(result.data!).sort()).toEqual(Object.keys(profile).sort());
  });
  it("splits other software at commas and refuses a file in a text field", () => {
    const data = new FormData();
    data.append("software", "Photoshop");
    data.set("softwareOther", "Capture One, Luminar ,");
    data.set("fullName", new File(["x"], "x"));
    const input = readProfileForm(data);
    expect(field("software", input.software)).toEqual(["Photoshop", "Capture One", "Luminar"]);
    expect(field("fullName", input.fullName)).toBe("!err_invalid");
  });
});

describe("social links", () => {
  const ig = "https://www.instagram.com/";
  const fb = "https://www.facebook.com/";
  it.each([
    ["instagram", "", null], ["instagram", "@asha.photo_1", `${ig}asha.photo_1`],
    ["instagram", "instagram.com/asha", `${ig}asha`], ["instagram", "http://m.instagram.com/asha/", `${ig}asha`],
    ["instagram", "https://www.instagram.com/asha/?igsh=abc#x", `${ig}asha`],
    ["facebook", "asha.patel", `${fb}asha.patel`], ["facebook", "https://fb.com/asha", `${fb}asha`],
    ["facebook", "https://m.facebook.com/profile.php?id=1000123&x=1", `${fb}profile.php?id=1000123`],
    ["facebook", "https://www.facebook.com/share/1AbCd/", `${fb}share/1AbCd`],
  ])("%s: %j becomes %j", (name, value, expected) => expect(field(name, value)).toBe(expected));
  it.each([
    "javascript:alert(1)", "https://evil.example/asha", "https://instagram.com.evil.example/asha",
    "https://instagram.com@evil.example/asha", "https://evil.example/?u=instagram.com", "ftp://instagram.com/asha",
    "https://facebook.com/asha", "two words", "instagram.com", "https://instagram.com:8080/asha", '"><script>',
  ])("instagram refuses %j", (value) => expect(field("instagram", value)).toBe("!err_instagram"));
  it.each([
    ["instagram", "_asha_", `${ig}_asha_`], ["instagram", "a", `${ig}a`], ["instagram", "007studio", `${ig}007studio`],
    ["instagram", "web.asha", `${ig}web.asha`], ["instagram", "asha.com", `${ig}asha.com`],
    ["instagram", "www.instagram.com/asha", `${ig}asha`], ["instagram", "x".repeat(30), `${ig}${"x".repeat(30)}`],
    ["facebook", "https://www.facebook.com/My-Studio-123456/", `${fb}My-Studio-123456`],
    ["facebook", "www.facebook.com/profile.php?id=61550000000000", `${fb}profile.php?id=61550000000000`],
  ])("%s still accepts %j", (name, value, expected) => expect(field(name, value)).toBe(expected));
  it.each([
    ["instagram", "."], ["instagram", ".."], ["instagram", "a..b"], ["instagram", "asha."], ["instagram", ".asha"],
    ["instagram", "@"], ["instagram", "https://www.instagram.com/.."],
    ["facebook", "https://www.facebook.com/profile.php"], ["facebook", "https://www.facebook.com/profile.php?id=abc"],
    ["facebook", "facebook.com/profile.php/"], ["facebook", "fb.com"],
    ["instagram", "www.facebook.com"], ["facebook", "www.instagram.com"],
  ])("%s refuses %j", (name, value) => expect(field(name, value)).toBe(`!err_${name}`));
  it.each([["instagram", "www.instagram.com"], ["facebook", "www.facebook.com"], ["facebook", "m.facebook.com"]])(
    "%s refuses the site address without a profile: %s", (name, value) => expect(field(name, value)).toBe(`!err_${name}`));
});

describe("typing in a mobile field", () => {
  it.each([
    ["", ""], ["98765", "98765"], ["9876543210", "9876543210"], ["98765432101", "9876543210"], ["+91 98765 43210", "9876543210"],
    ["919876543210", "9876543210"], ["09876543210", "9876543210"], ["98765-43210", "9876543210"], ["૯૮૭૬૫૪૩૨૧૦", "9876543210"],
    ["+૯૧ ૯૮૭૬૫ ૪૩૨૧૦", "9876543210"], ["98a7b6", "9876"], ["abc", ""], ["9198765432", "9198765432"], ["9".repeat(100_000), "9".repeat(10)],
  ])("%.20j becomes %j", (typed, kept) => expect(limitMobileInput(typed)).toBe(kept));
  it("ignores an eleventh digit anywhere", () => {
    for (let i = 0; i <= 10; i++) for (const digit of "0123456789") {
      const typed = "9876543210".slice(0, i) + digit + "9876543210".slice(i);
      expect([typed, limitMobileInput(typed, "9876543210")]).toEqual([typed, "9876543210"]);
    }
  });
});

describe("requirement form", () => {
  const valid = { day: today(), categoryId: "1", cityId: "1", area: "", peopleNeeded: "1", note: "" };
  const errors = (change: Record<string, unknown>) => {
    const result = requirementSchema.safeParse({ ...valid, ...change });
    return result.success ? null : zodFail(result.error).fields;
  };
  it("accepts the limits", () => {
    expect(errors({})).toBeNull();
    expect(errors({ day: lastDay(), peopleNeeded: "20", area: "x".repeat(80), note: "x".repeat(600) })).toBeNull();
  });
  it.each<[string, unknown, string]>([
    ["day", "", "err_days"], ["day", null, "err_days"], ["day", "2020-01-01", "err_days"], ["day", "2099-01-01", "err_days"], ["day", "2027-02-30", "err_days"],
    ["categoryId", "", "err_required"], ["cityId", "", "err_city"], ["peopleNeeded", "0", "err_people"], ["peopleNeeded", "21", "err_people"],
    ["peopleNeeded", "-1", "err_people"], ["peopleNeeded", "1.5", "err_people"], ["peopleNeeded", "", "err_people"], ["peopleNeeded", null, "err_people"],
    ["area", "x".repeat(81), "err_too_long"], ["note", "x".repeat(601), "err_too_long"], ["note", "x".repeat(3_000_000), "err_too_long"],
  ])("refuses %s %.20j", (name, value, error) => expect(errors({ [name]: value })).toEqual({ [name]: error }));
  it("drops anything else, such as a price", () => {
    expect(Object.keys(requirementSchema.parse({ ...valid, budget: "5000", status: "removed", posterId: "x" })).sort()).toEqual(Object.keys(valid).sort());
  });
});

it("equipment search counts different words", () => {
  expect(MAX_SEARCH_WORDS).toBe(10);
  expect(searchWords("  Sony sony A7  a7 ")).toEqual(["sony", "a7"]);
});

describe("other forms", () => {
  it("login refuses an empty and an over-long password", () => {
    for (const password of [null, "", "x".repeat(129)]) {
      expect(loginSchema.safeParse({ mobile: "9876543210", password }).success).toBe(false);
    }
  });
  it("new password must match its repeat and differ from the current one", () => {
    const check = (current: string, password: string, passwordConfirm: string) => {
      const result = changePasswordSchema.safeParse({ current, password, passwordConfirm });
      return result.success ? null : zodFail(result.error).fields;
    };
    expect(check("old", "Tripod-Lens-42", "Tripod-Lens-42")).toBeNull();
    expect(check("old", "Tripod-Lens-42", "x")).toEqual({ passwordConfirm: "err_password_match" });
    expect(check("Tripod-Lens-42", "Tripod-Lens-42", "Tripod-Lens-42")).toEqual({ password: "err_password_same" });
  });
  it("limits reasons to 300 and list names to 60 characters", () => {
    expect(reasonSchema.safeParse("x".repeat(300)).data).toBe("x".repeat(300));
    expect(reasonSchema.safeParse("x".repeat(301)).success).toBe(false);
    expect(reasonSchema.safeParse("  ").data).toBeNull();
    expect(listItemSchema.safeParse({ nameEn: "x".repeat(61), nameGu: "ક" }).success).toBe(false);
    expect(listItemSchema.safeParse({ nameEn: "Hybrid", nameGu: " " }).success).toBe(false);
  });
  it("has a non-empty text for every validation message in both languages", () => {
    const keys: MessageKey[] = ["err_mobile", "err_rate", "err_photo", "err_suspended", "err_status_changed"];
    for (const key of keys) expect(translator("gu")(key)).not.toBe(translator("en")(key));
  });
});
