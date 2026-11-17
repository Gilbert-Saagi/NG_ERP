
/* ============================================================
   B-records â€” shared helpers (used by the shell and both batch types)
   ============================================================ */

/* Local calendar date -> yyyy-mm-dd. Never use toISOString() for calendar
   dates: converting to UTC shifts the day by one in Uganda (UTC+3). */
function isoLocal(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
/** Date of day number n (n = 1 is the date itself) as yyyy-mm-dd, or null. */
function addDays(dateStr, n) {
  if (!dateStr) return null;
  const d = new Date(dateStr + "T00:00:00");
  if (isNaN(d)) return null;
  d.setDate(d.getDate() + (n - 1));
  return isoLocal(d);
}
function daysBetween(a, b) {
  if (!a || !b) return null;
  const da = new Date(a + "T00:00:00"), db = new Date(b + "T00:00:00");
  if (isNaN(da) || isNaN(db)) return null;
  return Math.round((db - da) / 86400000);
}
const num = (v) => (v === "" || v === null || v === undefined || isNaN(v) ? null : Number(v));

function fmtInt(n) {
  return n === null || n === undefined || isNaN(n) ? "â€”" : Math.round(n).toLocaleString("en-UG");
}
function fmtMoney(n) {
  return n === null || n === undefined || isNaN(n) ? "â€”" : Math.round(n).toLocaleString("en-UG");
}
function fmtDec(n, d = 2) {
  return n === null || n === undefined || isNaN(n) ? "â€”" : Number(n).toFixed(d);
}
function fmtPct(n, d = 1) {
  return n === null || n === undefined || isNaN(n) ? "â€”" : (n * 100).toFixed(d) + "%";
}
function fmtDate(iso) {
  if (!iso) return "â€”";
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d)) return "â€”";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
function shortDate(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  return isNaN(d) ? "" : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}
function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}
// Colors the Net Profit / Loss figure green for a profit, red for a loss.
function setProfitColor(id, amount) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove("is-profit", "is-loss");
  if (typeof amount === "number" && isFinite(amount)) {
    el.classList.add(amount < 0 ? "is-loss" : "is-profit");
  }
}

/* Cost categories shared by both batch types (suggestions while typing). */
const COMMON_COST_CATEGORIES = [
  "Labour", "Transport", "Bedding / Litter (wood shavings, husks)",
  "Charcoal / Briquettes / Gas (brooding heat)", "Electricity / Lighting", "Water",
  "Veterinary services", "Vaccines & Drugs", "Disinfectants & Biosecurity",
  "Feed additives / Supplements", "Drinkers, Feeders & Equipment",
  "Repairs & Maintenance", "House Rent", "Marketing", "Miscellaneous",
];

const BroilerEngine = (function () {
const APP_VERSION = "1.2.2";
const FEED_PHASES = ["Pre-Starter", "Starter", "Grower", "Finisher"];
const DAILY_ROWS = 90;
const MED_ROWS = 100;
const COST_ROWS = 150;

/* Vaccines & drugs used in broiler production in Uganda.
   Names follow trade labels farmers see at agrovets, plus common generics.
   Drawn from NDA veterinary drug register entries (e.g. Cevac, Nobilis,
   Hipraviar, Tabic, Gumbohatch, Poulvac, Medivac, MB Gumboro), MAAIF
   poultry treatment guidelines, and products commonly stocked in Uganda
   vet shops. Start typing to filter; any other product name can still be typed. */
const BROILER_MEDS = [
  /* â€”â€”â€” Newcastle (ND) â€” NDA-registered & common Uganda brands â€”â€”â€” */
  "Vaccine â€” Newcastle Hitchner B1",
  "Vaccine â€” Newcastle LaSota (e.g. Cevac New L, Medivac ND Lasota)",
  "Vaccine â€” Newcastle I-2 thermostable (e.g. Avivax ND I-2, Kukustar)",
  "Vaccine â€” Newcastle V.H. strain (e.g. Tabic V.H.)",
  "Vaccine â€” Newcastle Clone / Hipraviar Clon",
  "Vaccine â€” Newcastle Komarov / K strain",
  "Vaccine â€” Newcastle inactivated (e.g. Nectiv Forte)",
  /* â€”â€”â€” Gumboro / IBD â€”â€”â€” */
  "Vaccine â€” Gumboro Intermediate (e.g. Nobilis Gumboro D78)",
  "Vaccine â€” Gumboro Intermediate Plus (e.g. Nobilis Gumboro 228E)",
  "Vaccine â€” Gumboro MB strain (e.g. MB Gumboro vaccine)",
  "Vaccine â€” Gumboro Gumbohatch (Hipra)",
  "Vaccine â€” Gumboro IBA-VAC / 1-65PV",
  "Vaccine â€” Gumboro Winterfield 2512 (e.g. Avi IBD Plus)",
  "Vaccine â€” Gumboro Medivac Gumboro B",
  /* â€”â€”â€” Infectious Bronchitis â€”â€”â€” */
  "Vaccine â€” IB H120 (Massachusetts)",
  "Vaccine â€” IB QX (e.g. Poulvac IB QX)",
  "Vaccine â€” Nobilis IB 4-91",
  /* â€”â€”â€” Combined vaccines (common at hatcheries / agrovets) â€”â€”â€” */
  "Vaccine â€” ND + IB live (e.g. Hipraviar B1/H120, V.H.+H120, Medivac ND-IB)",
  "Vaccine â€” ND + IB inactivated combined",
  "Vaccine â€” ND + IB + Gumboro inactivated (e.g. ND+IB+VP2)",
  "Vaccine â€” ND + IB + Gumboro + Reovirus inactivated",
  "Vaccine â€” Newcastle + Gumboro combined (e.g. Innovax ND-IBD)",
  "Vaccine â€” Marek's + Gumboro HVT-vector (e.g. Vaxxitek HVT+IBD)",
  "Vaccine â€” Marek's HVT + Rispens (e.g. Rismavac)",
  "Vaccine â€” Avisan Multi (IB + ND + EDS inactivated)",
  /* â€”â€”â€” Other vaccines â€”â€”â€” */
  "Vaccine â€” Marek's Disease (HVT / single strain)",
  "Vaccine â€” Fowl Pox (wing web)",
  "Vaccine â€” Fowl Typhoid (Salmonella gallinarum)",
  "Vaccine â€” Fowl Cholera",
  "Vaccine â€” Infectious Coryza",
  "Vaccine â€” Avian Reovirus",
  /* â€”â€”â€” Antibiotics (common Uganda poultry / MAAIF guidelines) â€”â€”â€” */
  "Antibiotic â€” Oxytetracycline (Oxytet / Oxyveto)",
  "Antibiotic â€” Tetracycline 20% / 25% WSP",
  "Antibiotic â€” Doxycycline (Doxyvet / Doxyvit)",
  "Antibiotic â€” Tylosin (Tylan / Tylovet)",
  "Antibiotic â€” Tylosin + Doxycycline (Tylodoxy / Doxy Tylovet Plus)",
  "Antibiotic â€” Enrofloxacin (Enrosol, Interflox, Ashienro, Enrocure)",
  "Antibiotic â€” Amoxicillin (Amoxyvet)",
  "Antibiotic â€” Ampicillin + Cloxacillin (Ampiclox)",
  "Antibiotic â€” Neomycin (Neo-Vet)",
  "Antibiotic â€” Erythromycin (Erythrovet)",
  "Antibiotic â€” Gentamicin (Genta-Vet)",
  "Antibiotic â€” Colistin (Colivet / Colistin sulphate)",
  "Antibiotic â€” Ciprofloxacin (Ciprovet)",
  "Antibiotic â€” Sulpha + Trimethoprim (Cosumix, Trisul, Primovet, Vectonor)",
  "Antibiotic â€” Sulfadimidine (Intradine / S-Dime)",
  "Antibiotic â€” Flumequine",
  "Antibiotic â€” Tiamulin (Denagard)",
  "Antibiotic â€” Keprocoeryl / multi-antibiotic combo",
  "Antibiotic â€” Zinc Bacitracin / BMD (enteritis)",
  "Antibiotic â€” Furazolidone WSP (Fuzol)",
  "Antibiotic â€” Streptomycin",
  /* â€”â€”â€” Coccidiostats â€”â€”â€” */
  "Coccidiostat â€” Amprolium (Amprolin-300, Ampronor, Ampromed, Asampro)",
  "Coccidiostat â€” Amprolium + Sulfaquinoxaline + Vit A/K",
  "Coccidiostat â€” Toltrazuril (Baycox)",
  "Coccidiostat â€” Diclazuril (Diclacox)",
  "Coccidiostat â€” Sulfaclozine (ESB3)",
  "Coccidiostat â€” Cocci Plus / Coccid",
  /* â€”â€”â€” Dewormers â€”â€”â€” */
  "Dewormer â€” Albendazole (Alben)",
  "Dewormer â€” Piperazine WSP",
  "Dewormer â€” Levamisole (Levacide poultry)",
  "Dewormer â€” Ivermectin (Ivomec)",
  "Dewormer â€” Ascarex",
  /* â€”â€”â€” Vitamins, electrolytes, probiotics â€”â€”â€” */
  "Supplement â€” Aminovit / Amino acids + vitamins",
  "Supplement â€” Amino Vital / Vitaflash Aminoacid",
  "Supplement â€” Introvit A+ / multivitamin WSP",
  "Supplement â€” Cholivit / liver tonic",
  "Supplement â€” Vitalyte / electrolytes ORS",
  "Supplement â€” Vitamin C WSP (anti-stress)",
  "Supplement â€” Vitamin AD3E",
  "Supplement â€” Egosin / growth booster",
  "Supplement â€” Chick formula / Mayai formula",
  "Supplement â€” GutShield / probiotic (Bacillus)",
  "Supplement â€” Glucose / energy booster",
  /* â€”â€”â€” Disinfectants & farm chemicals â€”â€”â€” */
  "Disinfectant â€” Virkon S",
  "Disinfectant â€” Jik / sodium hypochlorite",
  "Disinfectant â€” Iodine solution / iodophor",
  "Disinfectant â€” Formalin",
  "Disinfectant â€” Norocleanse / phenolics",
  "Disinfectant â€” Quaternary ammonium (QAC)",
  "Disinfectant â€” Glutaraldehyde",
];

/* Common non-feed cost categories in broiler production â€” shown as text
   suggestions while typing in Operational Costs. Any category can still be typed freely. */
const COST_CATEGORIES = [
  "Labour",
  "Transport",
  "Bedding / Litter (wood shavings, husks)",
  "Charcoal / Briquettes (brooding heat)",
  "Gas / LPG (brooding heat)",
  "Electricity",
  "Water",
  "Veterinary services",
  "Vaccines & Drugs",
  "Disinfectants & Biosecurity",
  "Feed additives / Supplements",
  "Drinkers, Feeders & Equipment",
  "Repairs & Maintenance",
  "House Rent",
  "Marketing",
  "Miscellaneous",
];

/**
 * Recompute the entire workbook from raw state.
 * state = { setup, feed:[4], daily:[90], meds:[], costs:[], comments }
 * Returns a `computed` object with every derived value, mirroring
 * the sheet names/cells of the original spreadsheet.
 */
function recompute(state) {
  const s = state.setup;
  const feed = state.feed;
  const daily = state.daily;

  // ---------- Feed Program: Start/End Date per phase ----------
  const feedComputed = feed.map((p) => {
    let startDate = null, endDate = null;
    if (p.used && s.placementDate) {
      startDate = addDays(s.placementDate, p.startDay);
      endDate = addDays(s.placementDate, p.endDay);
    }
    return { ...p, startDate, endDate };
  });

  function phaseForDay(dayNo) {
    for (const p of feedComputed) {
      if (p.used && dayNo >= p.startDay && dayNo <= p.endDay) return p.name;
    }
    return "";
  }
  function priceForPhase(phaseName) {
    const p = feedComputed.find((x) => x.name === phaseName);
    return p ? num(p.priceKg) : null;
  }

  // ---------- Daily Record ----------
  const chicksPlaced = num(s.chicksPlaced);
  // Farmers enter chick/bird weight in GRAMS (easier than typing "0.045" kg
  // for a day-old chick) â€” convert to kg here, once, so every formula below
  // (daily gain, FCR) keeps working in kg exactly as before. This conversion
  // is scoped to only these two weight fields; nothing else in the app changes.
  const openingWeightG = num(s.openingWeight);
  const openingWeight = openingWeightG === null ? null : openingWeightG / 1000;
  const normalRatio = num(s.normalWaterRatio);
  const hotRatio = num(s.hotWaterRatio);

  let cumMortality = 0;
  let cumFeed = 0;
  let prevWeight = null;
  const dailyComputed = [];

  for (let i = 0; i < DAILY_ROWS; i++) {
    const dayNo = i + 1;
    const row = daily[i] || {};
    const feedConsumed = num(row.feedConsumed);
    const mortality = num(row.mortality);
    const avgWeightG = num(row.avgWeight); // farmer's entry, in grams
    const avgWeight = avgWeightG === null ? null : avgWeightG / 1000; // kg, for FCR math
    const temp = num(row.temperature);

    // Date: only within placement..harvest window
    let date = null;
    if (s.placementDate) {
      const candidate = addDays(s.placementDate, dayNo);
      if (!s.harvestDate || daysBetween(s.harvestDate, candidate) <= 0) {
        date = candidate;
      }
    }

    const feedType = date ? phaseForDay(dayNo) : "";

    const waterRatio = temp !== null && temp >= 30 ? hotRatio : normalRatio;
    const water = feedConsumed !== null && waterRatio !== null ? feedConsumed * waterRatio : null;

    // Daily Gain is shown in grams (matches how the weight was entered) â€”
    // computed from the kg values above, then converted back for display.
    const dailyGain =
      avgWeight === null
        ? null
        : i === 0
        ? (openingWeight === null ? null : (avgWeight - openingWeight) * 1000)
        : (prevWeight === null ? null : (avgWeight - prevWeight) * 1000);

    cumMortality += mortality || 0;
    // Birds still alive after deaths only (used for FCR gain maths)
    const liveAfterMort = chicksPlaced === null ? null : Math.max(0, chicksPlaced - cumMortality);
    // Birds sold on or before this day's date reduce how many are still in the house
    const salesRowsEarly = Array.isArray(state.sales) ? state.sales : [];
    let cumSoldToDate = 0;
    if (date) {
      salesRowsEarly.forEach((r) => {
        const b = num(r.birds);
        if (b === null || b <= 0) return;
        if (!r.date) return; // undated sales only affect totals, not daily live until dated
        const diff = daysBetween(r.date, date);
        if (diff !== null && diff >= 0) cumSoldToDate += b;
      });
    }
    // Live birds still in the house at end of day = survivors âˆ’ offtakes so far
    const liveEnd = liveAfterMort === null ? null : Math.max(0, liveAfterMort - cumSoldToDate);
    const mortPct = chicksPlaced ? cumMortality / chicksPlaced : null;

    const feedPrice = feedType ? priceForPhase(feedType) : null;
    const dailyFeedCost = feedConsumed !== null && feedPrice !== null ? feedConsumed * feedPrice : null;

    cumFeed += feedConsumed || 0;

    // FCR uses birds after mortality (not after sales) so offtakes do not
    // artificially inflate FCR â€” feed already eaten by sold birds still counts
    // against the flock's weight gain of remaining + sold production basis.
    let cumFCR = null;
    if (
      liveAfterMort !== null &&
      avgWeight !== null &&
      chicksPlaced !== null &&
      openingWeight !== null &&
      cumFeed !== null
    ) {
      const denom = Math.max(0.0001, liveAfterMort * avgWeight - chicksPlaced * openingWeight);
      cumFCR = cumFeed / denom;
    }

    dailyComputed.push({
      dayNo, date, feedType, water, dailyGain,
      liveEnd, liveAfterMort, cumSoldToDate, cumMortality, mortPct, feedPrice, dailyFeedCost,
      feedUnpriced: feedConsumed !== null && feedConsumed > 0 && feedPrice === null,
      cumFeed, cumFCR,
      hasEntry: feedConsumed !== null || mortality !== null || avgWeightG !== null,
    });

    if (avgWeight !== null) prevWeight = avgWeight;
  }

  // ---------- Batch Setup derived ----------
  const totalChickCost =
    chicksPlaced !== null && num(s.chickCostPerBird) !== null
      ? chicksPlaced * num(s.chickCostPerBird)
      : null;

  const sumMortality = daily.reduce((a, r) => a + (num(r.mortality) || 0), 0);
  // Survivors after deaths (before offtakes)
  const survivors = chicksPlaced === null ? null : Math.max(0, chicksPlaced - sumMortality);

  // Sales: if the farmer logged offtakes, use those; otherwise assume all
  // remaining live birds are sold at the Batch Setup selling price.
  const salesRows = Array.isArray(state.sales) ? state.sales : [];
  const salesBirdsLogged = salesRows.reduce((a, r) => a + (num(r.birds) || 0), 0);
  const salesLotsRevenue = salesRows.reduce((a, r) => {
    const b = num(r.birds), p = num(r.pricePerBird);
    return a + ((b !== null && p !== null) ? b * p : 0);
  }, 0);
  const useLoggedSales = salesRows.length > 0 && salesBirdsLogged > 0;
  // Birds still on the farm (available to sell) after deaths and offtakes
  const birdsAvailable = survivors === null
    ? null
    : Math.max(0, survivors - (useLoggedSales ? salesBirdsLogged : 0));
  const numberSold = useLoggedSales ? salesBirdsLogged : survivors;
  const salesRevenue = useLoggedSales
    ? salesLotsRevenue + (num(s.otherRevenue) || 0)
    : (numberSold !== null && num(s.sellingPrice) !== null
        ? numberSold * num(s.sellingPrice) + (num(s.otherRevenue) || 0)
        : null);

  // Stocking density (birds / mÂ² at placement)
  const houseL = num(s.houseLengthM), houseW = num(s.houseWidthM);
  const houseArea = (houseL !== null && houseW !== null && houseL > 0 && houseW > 0) ? houseL * houseW : null;
  const stockingDensity = (chicksPlaced !== null && houseArea) ? chicksPlaced / houseArea : null;

  // Targets
  const targetWeightG = num(s.targetWeightG);
  const targetFCR = num(s.targetFCR);

  const feedCostTotal = dailyComputed.reduce((a, d) => a + (d.dailyFeedCost || 0), 0);
  const unpricedFeedDays = dailyComputed.filter((d) => d.feedUnpriced).length;
  const unpricedFeedKg = dailyComputed.reduce((a, d, i) => a + (d.feedUnpriced ? (num(daily[i] && daily[i].feedConsumed) || 0) : 0), 0);
  const opCostTotal = state.costs.reduce((a, c) => {
    let v = num(c.amount);
    // If amount was left blank but description is a pure number (common mis-entry), use it
    if (v === null || v === 0) {
      const d = String(c.description || "").replace(/,/g, "").trim();
      if (d && /^\d+(\.\d+)?$/.test(d)) v = num(d);
    }
    return a + (v || 0);
  }, 0);

  const totalCostReal =
    totalChickCost === null && feedCostTotal === 0 && opCostTotal === 0
      ? null
      : (totalChickCost || 0) + (feedCostTotal || 0) + (opCostTotal || 0);

  const netProfit =
    salesRevenue !== null && totalCostReal !== null ? salesRevenue - totalCostReal : null;

  const breakEvenPrice =
    numberSold && totalCostReal !== null ? totalCostReal / numberSold : null;

  const breakEvenBirds =
    num(s.sellingPrice) && totalChickCost !== null
      ? Math.ceil((totalChickCost + feedCostTotal + opCostTotal) / num(s.sellingPrice))
      : null;

  const mortalityPct = chicksPlaced ? sumMortality / chicksPlaced : null;
  // Final birds still in the house = survivors after deaths and all logged sales
  const finalLiveBirds = birdsAvailable;

  let lastAvgWeight = null;
  let lastFCR = null;
  for (let i = DAILY_ROWS - 1; i >= 0; i--) {
    if (lastAvgWeight === null && num(daily[i] && daily[i].avgWeight) !== null) {
      lastAvgWeight = num(daily[i].avgWeight);
    }
    if (lastFCR === null && dailyComputed[i].cumFCR !== null) {
      lastFCR = dailyComputed[i].cumFCR;
    }
    if (lastAvgWeight !== null && lastFCR !== null) break;
  }

  const totalFeedConsumed = daily.reduce((a, r) => a + (num(r.feedConsumed) || 0), 0);
  const totalWaterRequired = dailyComputed.reduce((a, d) => a + (d.water || 0), 0);

  const costPerBirdSold = numberSold && totalCostReal !== null ? totalCostReal / numberSold : null;
  const profitMargin = salesRevenue ? netProfit / salesRevenue : null;

  const activePhases = feedComputed.filter((p) => p.used).map((p) => p.name).join(", ");

  // Weekly aggregates (weeks 1â€“6 covering days 1â€“42)
  const weeks = [];
  for (let w = 0; w < 6; w++) {
    const start = w * 7, end = start + 7;
    let feed = 0, mort = 0, lastWt = null, lastFcr = null;
    for (let i = start; i < end && i < DAILY_ROWS; i++) {
      feed += num(daily[i] && daily[i].feedConsumed) || 0;
      mort += num(daily[i] && daily[i].mortality) || 0;
      if (num(daily[i] && daily[i].avgWeight) !== null) lastWt = num(daily[i].avgWeight);
      if (dailyComputed[i] && dailyComputed[i].cumFCR !== null) lastFcr = dailyComputed[i].cumFCR;
    }
    weeks.push({ week: w + 1, feed, mort, lastWt, lastFcr });
  }

  const weightVsTarget =
    lastAvgWeight !== null && targetWeightG !== null ? lastAvgWeight - targetWeightG : null;
  const fcrVsTarget =
    lastFCR !== null && targetFCR !== null ? lastFCR - targetFCR : null;

  return {
    feed: feedComputed,
    daily: dailyComputed,
    weeks,
    sales: {
      birdsLogged: salesBirdsLogged,
      lotsRevenue: salesLotsRevenue,
      useLogged: useLoggedSales,
      // Unsold = birds still on the farm (already survivors âˆ’ logged sales)
      unsold: birdsAvailable,
      survivors,
    },
    setup: {
      totalChickCost,
      birdsAvailable,
      numberSold,
      salesRevenue,
      feedCostTotal, unpricedFeedDays, unpricedFeedKg,
      opCostTotal,
      totalCost: totalCostReal,
      netProfit,
      breakEvenPrice,
      breakEvenBirds,
      sumMortality,
      mortalityPct,
      finalLiveBirds,
      lastAvgWeight,
      totalFeedConsumed,
      totalWaterRequired,
      finalFCR: lastFCR,
      costPerBirdSold,
      profitMargin,
      activePhases,
      stockingDensity,
      houseArea,
      targetWeightG,
      targetFCR,
      weightVsTarget,
      fcrVsTarget,
    },
  };
}


return { recompute, FEED_PHASES, DAILY_ROWS, MED_ROWS, COST_ROWS, BROILER_MEDS, COST_CATEGORIES };
})();

const LayerEngine = (function () {
/* ============================================================
   B-records â€” Layer Batch Record
   Formula engine â€” a port of the Layer Batch Record spreadsheet
   (Batch Setup / Feed Program / Weekly Record / Egg Production Log /
   Vaccination Log / Other Costs / Spent Hen & Other Sales / Batch Report).
   Everything is numbers, not strings.

   Week numbering used everywhere except vaccines:
     "Week of life" 1 = the first 7 days of the bird's life.
     A batch placed at Starting Age 0 starts in week of life 1;
     a batch placed at Starting Age 16 starts in week of life 17.
   Vaccines use "age in weeks" (0 = day-old) as in the spreadsheet.
   ============================================================ */

const APP_VERSION = "1.0.0";
const DAY_ROWS = 525;          // 75 weeks x 7 days
const WEEK_ROWS = 75;
const VAX_ROWS = 80;
const MED_ROWS = 150;
const COST_ROWS = 200;
const SALE_ROWS = 150;

const BREEDS = [
  "Isa Brown", "Lohmann Brown", "Hy-Line Brown", "Bovans Brown", "Shaver Brown",
  "Novogen Brown", "Hisex Brown", "Dekalb Brown", "Bovans White", "Lohmann LSL-Lite (white)",
  "Hy-Line W-36 (white)", "Dekalb White", "Kuroiler / improved dual-purpose", "Local / kienyeji cross", "Other",
];

/* Sales rows: "Item" decides how a row is treated. */
const SALE_ITEMS = [
  "Egg trays",
  "Loose eggs",
  "Spent hens",
  "Culled birds",
  "Manure",
  "Empty feed bags",
  "Other",
];
function saleKind(item) {
  const t = String(item || "").toLowerCase();
  if (t.indexOf("tray") !== -1) return "tray";
  if (t.indexOf("loose") !== -1) return "loose";
  if (t.indexOf("hen") !== -1 || t.indexOf("cull") !== -1 || t.indexOf("bird") !== -1) return "bird";
  return "other";
}

/* Standard Ugandan layer vaccination & deworming schedule (from the spreadsheet).
   plannedWk = bird AGE in weeks (0 = day-old). Farmers can edit / add / delete rows. */
function standardVaxSchedule() {
  const rows = [
    { vaccine: "Marek's", plannedWk: 0, dosage: "0.2 ml/chick", route: "Injection (hatchery)", notes: "Usually done at the hatchery" },
    { vaccine: "Newcastle + IB", plannedWk: 1, dosage: "1 drop/bird", route: "Eye drop", notes: "" },
    { vaccine: "Gumboro 1st", plannedWk: 2, dosage: "As label", route: "Drinking water", notes: "" },
    { vaccine: "Gumboro 2nd", plannedWk: 3, dosage: "As label", route: "Drinking water", notes: "" },
    { vaccine: "Newcastle + IB booster", plannedWk: 4, dosage: "As label", route: "Drinking water", notes: "" },
    { vaccine: "Fowl Pox", plannedWk: 7, dosage: "1 stab/bird", route: "Wing web", notes: "Planned between week 6 and 8" },
    { vaccine: "Fowl Typhoid", plannedWk: 9, dosage: "As label", route: "Injection", notes: "Planned between week 8 and 10" },
  ];
  for (let w = 12; w <= 68; w += 8) {
    rows.push({ vaccine: "Newcastle (repeat every 8 weeks)", plannedWk: w, dosage: "As label", route: "Drinking water", notes: "" });
  }
  for (let w = 12; w <= 68; w += 8) {
    rows.push({ vaccine: "Deworming (repeat every 8 weeks)", plannedWk: w, dosage: "As label", route: "Drinking water", notes: "" });
  }
  return rows.map((r) => ({ ...r, actualDate: "", done: false }));
}

/* Default lifecycle phases (week of life, inclusive). Farmers can edit names and weeks. */
function defaultPhases() {
  return [
    { name: "Brooding", startWk: 1, endWk: 6 },
    { name: "Rearing", startWk: 7, endWk: 8 },
    { name: "Growing", startWk: 9, endWk: 16 },
    { name: "Pre-Lay", startWk: 17, endWk: 17 },
    { name: "Lay (to peak)", startWk: 18, endWk: 40 },
    { name: "Post-Peak", startWk: 41, endWk: 60 },
    { name: "Late-Lay", startWk: 61, endWk: 75 },
  ];
}
/* Default 5-phase feed programme (week of life, inclusive). */
function defaultFeed() {
  return [
    { name: "Chick Starter Mash", used: true, startWk: 1, endWk: 6, priceKg: "", notes: "20-21% crude protein / 1% calcium" },
    { name: "Grower Mash", used: true, startWk: 7, endWk: 14, priceKg: "", notes: "16-17% crude protein / 1% calcium" },
    { name: "Pre-Layer Mash", used: true, startWk: 15, endWk: 17, priceKg: "", notes: "16% crude protein / 2% calcium" },
    { name: "Layer Mash Phase 1 (peak)", used: true, startWk: 18, endWk: 40, priceKg: "", notes: "16-17% crude protein / 3.8-4.0% calcium" },
    { name: "Layer Mash Phase 2 (post-peak)", used: true, startWk: 41, endWk: 75, priceKg: "", notes: "15.5-16% crude protein / 4.0-4.2% calcium" },
  ];
}

/* Vaccines & drugs used in layer production in Uganda (suggestions while typing). */
const LAYER_MEDS = [
  /* â€”â€”â€” Layer-specific additions â€”â€”â€” */
  "Vaccine â€” Egg Drop Syndrome EDS-76 (inactivated)",
  "Vaccine â€” Avian Encephalomyelitis AE (e.g. wing web / drinking water)",
  "Vaccine â€” ND + IB + EDS inactivated (layer, pre-lay booster)",
  "Vaccine â€” Fowl Pox + AE combined",
  "Vaccine â€” Salmonella enteritidis / typhimurium (inactivated)",
  "Vaccine â€” Infectious Laryngotracheitis (ILT)",
  "Supplement â€” Calcium + Vitamin D3 (shell quality)",
  "Supplement â€” Shell grit / limestone",
  "Supplement â€” Layer booster / egg-shell formula",
  "Supplement â€” Liver tonic (e.g. Livotonic)",
  "Antibiotic â€” Oxytetracycline (egg withdrawal applies)",
  "Dewormer â€” Fenbendazole",
  /* â€”â€”â€” Newcastle (ND) â€” NDA-registered & common Uganda brands â€”â€”â€” */
  "Vaccine â€” Newcastle Hitchner B1",
  "Vaccine â€” Newcastle LaSota (e.g. Cevac New L, Medivac ND Lasota)",
  "Vaccine â€” Newcastle I-2 thermostable (e.g. Avivax ND I-2, Kukustar)",
  "Vaccine â€” Newcastle V.H. strain (e.g. Tabic V.H.)",
  "Vaccine â€” Newcastle Clone / Hipraviar Clon",
  "Vaccine â€” Newcastle Komarov / K strain",
  "Vaccine â€” Newcastle inactivated (e.g. Nectiv Forte)",
  /* â€”â€”â€” Gumboro / IBD â€”â€”â€” */
  "Vaccine â€” Gumboro Intermediate (e.g. Nobilis Gumboro D78)",
  "Vaccine â€” Gumboro Intermediate Plus (e.g. Nobilis Gumboro 228E)",
  "Vaccine â€” Gumboro MB strain (e.g. MB Gumboro vaccine)",
  "Vaccine â€” Gumboro Gumbohatch (Hipra)",
  "Vaccine â€” Gumboro IBA-VAC / 1-65PV",
  "Vaccine â€” Gumboro Winterfield 2512 (e.g. Avi IBD Plus)",
  "Vaccine â€” Gumboro Medivac Gumboro B",
  /* â€”â€”â€” Infectious Bronchitis â€”â€”â€” */
  "Vaccine â€” IB H120 (Massachusetts)",
  "Vaccine â€” IB QX (e.g. Poulvac IB QX)",
  "Vaccine â€” Nobilis IB 4-91",
  /* â€”â€”â€” Combined vaccines (common at hatcheries / agrovets) â€”â€”â€” */
  "Vaccine â€” ND + IB live (e.g. Hipraviar B1/H120, V.H.+H120, Medivac ND-IB)",
  "Vaccine â€” ND + IB inactivated combined",
  "Vaccine â€” ND + IB + Gumboro inactivated (e.g. ND+IB+VP2)",
  "Vaccine â€” ND + IB + Gumboro + Reovirus inactivated",
  "Vaccine â€” Newcastle + Gumboro combined (e.g. Innovax ND-IBD)",
  "Vaccine â€” Marek's + Gumboro HVT-vector (e.g. Vaxxitek HVT+IBD)",
  "Vaccine â€” Marek's HVT + Rispens (e.g. Rismavac)",
  "Vaccine â€” Avisan Multi (IB + ND + EDS inactivated)",
  /* â€”â€”â€” Other vaccines â€”â€”â€” */
  "Vaccine â€” Marek's Disease (HVT / single strain)",
  "Vaccine â€” Fowl Pox (wing web)",
  "Vaccine â€” Fowl Typhoid (Salmonella gallinarum)",
  "Vaccine â€” Fowl Cholera",
  "Vaccine â€” Infectious Coryza",
  "Vaccine â€” Avian Reovirus",
  /* â€”â€”â€” Antibiotics (common Uganda poultry / MAAIF guidelines) â€”â€”â€” */
  "Antibiotic â€” Oxytetracycline (Oxytet / Oxyveto)",
  "Antibiotic â€” Tetracycline 20% / 25% WSP",
  "Antibiotic â€” Doxycycline (Doxyvet / Doxyvit)",
  "Antibiotic â€” Tylosin (Tylan / Tylovet)",
  "Antibiotic â€” Tylosin + Doxycycline (Tylodoxy / Doxy Tylovet Plus)",
  "Antibiotic â€” Enrofloxacin (Enrosol, Interflox, Ashienro, Enrocure)",
  "Antibiotic â€” Amoxicillin (Amoxyvet)",
  "Antibiotic â€” Ampicillin + Cloxacillin (Ampiclox)",
  "Antibiotic â€” Neomycin (Neo-Vet)",
  "Antibiotic â€” Erythromycin (Erythrovet)",
  "Antibiotic â€” Gentamicin (Genta-Vet)",
  "Antibiotic â€” Colistin (Colivet / Colistin sulphate)",
  "Antibiotic â€” Ciprofloxacin (Ciprovet)",
  "Antibiotic â€” Sulpha + Trimethoprim (Cosumix, Trisul, Primovet, Vectonor)",
  "Antibiotic â€” Sulfadimidine (Intradine / S-Dime)",
  "Antibiotic â€” Flumequine",
  "Antibiotic â€” Tiamulin (Denagard)",
  "Antibiotic â€” Keprocoeryl / multi-antibiotic combo",
  "Antibiotic â€” Zinc Bacitracin / BMD (enteritis)",
  "Antibiotic â€” Furazolidone WSP (Fuzol)",
  "Antibiotic â€” Streptomycin",
  /* â€”â€”â€” Coccidiostats â€”â€”â€” */
  "Coccidiostat â€” Amprolium (Amprolin-300, Ampronor, Ampromed, Asampro)",
  "Coccidiostat â€” Amprolium + Sulfaquinoxaline + Vit A/K",
  "Coccidiostat â€” Toltrazuril (Baycox)",
  "Coccidiostat â€” Diclazuril (Diclacox)",
  "Coccidiostat â€” Sulfaclozine (ESB3)",
  "Coccidiostat â€” Cocci Plus / Coccid",
  /* â€”â€”â€” Dewormers â€”â€”â€” */
  "Dewormer â€” Albendazole (Alben)",
  "Dewormer â€” Piperazine WSP",
  "Dewormer â€” Levamisole (Levacide poultry)",
  "Dewormer â€” Ivermectin (Ivomec)",
  "Dewormer â€” Ascarex",
  /* â€”â€”â€” Vitamins, electrolytes, probiotics â€”â€”â€” */
  "Supplement â€” Aminovit / Amino acids + vitamins",
  "Supplement â€” Amino Vital / Vitaflash Aminoacid",
  "Supplement â€” Introvit A+ / multivitamin WSP",
  "Supplement â€” Cholivit / liver tonic",
  "Supplement â€” Vitalyte / electrolytes ORS",
  "Supplement â€” Vitamin C WSP (anti-stress)",
  "Supplement â€” Vitamin AD3E",
  "Supplement â€” Egosin / growth booster",
  "Supplement â€” Chick formula / Mayai formula",
  "Supplement â€” GutShield / probiotic (Bacillus)",
  "Supplement â€” Glucose / energy booster",
  /* â€”â€”â€” Disinfectants & farm chemicals â€”â€”â€” */
  "Disinfectant â€” Virkon S",
  "Disinfectant â€” Jik / sodium hypochlorite",
  "Disinfectant â€” Iodine solution / iodophor",
  "Disinfectant â€” Formalin",
  "Disinfectant â€” Norocleanse / phenolics",
  "Disinfectant â€” Quaternary ammonium (QAC)",
  "Disinfectant â€” Glutaraldehyde",
];

/* Common non-feed cost categories in layer production. */
const COST_CATEGORIES = [
  "Labour",
  "Transport",
  "Bedding / Litter (wood shavings, husks)",
  "Egg trays / Crates / Packaging",
  "Cages, Nest boxes & Equipment",
  "Drinkers, Feeders & Equipment",
  "Lighting / Electricity",
  "Charcoal / Briquettes / Gas (brooding heat)",
  "Water",
  "Veterinary services",
  "Vaccines & Drugs",
  "Disinfectants & Biosecurity",
  "Feed additives / Supplements / Shell grit",
  "Manure handling",
  "Repairs & Maintenance",
  "House Rent",
  "Marketing",
  "Licences & Insurance",
  "Miscellaneous",
];

/**
 * Recompute the entire workbook from raw state.
 * state = { setup, phases:[7], feed:[5], daily:[525], vax:[], meds:[], costs:[], sales:[], comments }
 */
function recompute(state, todayIso) {
  const s = state.setup;
  const placement = s.placementDate || "";
  const placed = num(s.pulletsPlaced);
  const startAge = Math.max(0, Math.floor(num(s.startingAgeWeeks) || 0));
  const ept = num(s.eggsPerTray) > 0 ? num(s.eggsPerTray) : 30;
  const onsetWk = num(s.layOnsetWk) > 0 ? num(s.layOnsetWk) : 18;
  const peakStartWk = num(s.peakStartWk) > 0 ? num(s.peakStartWk) : 26;
  const peakEndWk = num(s.peakEndWk) > 0 ? num(s.peakEndWk) : 28;
  const depletionWk = num(s.depletionWk) > 0 ? num(s.depletionWk) : 72;
  const normalRatio = num(s.normalWaterRatio);
  const hotRatio = num(s.hotWaterRatio);

  const dateOfDayNo = (n) => (placement && n >= 1 ? addDays(placement, n) : null);
  const wkStartDayNo = (w) => (w - 1 - startAge) * 7 + 1;
  const wkEndDayNo = (w) => (w - startAge) * 7;
  const wkStartDate = (w) => dateOfDayNo(wkStartDayNo(w));
  const wkEndDate = (w) => dateOfDayNo(wkEndDayNo(w));
  /** True when that week of life ended before the birds were placed. */
  const beforePlacement = (w) => wkEndDayNo(w) < 1;

  // ---------- Lifecycle phases ----------
  const phases = (state.phases || []).map((p) => ({
    ...p,
    startDate: wkStartDate(num(p.startWk) || 0),
    endDate: wkEndDate(num(p.endWk) || 0),
    before: beforePlacement(num(p.endWk) || 0),
  }));
  function phaseForWeek(w) {
    for (const p of phases) {
      const a = num(p.startWk), b = num(p.endWk);
      if (a !== null && b !== null && w >= a && w <= b) return p.name;
    }
    return "";
  }

  // ---------- Feed programme ----------
  const feed = (state.feed || []).map((p) => ({
    ...p,
    startDate: p.used ? wkStartDate(num(p.startWk) || 0) : null,
    endDate: p.used ? wkEndDate(num(p.endWk) || 0) : null,
  }));
  function feedForWeek(w) {
    for (const p of feed) {
      const a = num(p.startWk), b = num(p.endWk);
      if (p.used && a !== null && b !== null && w >= a && w <= b) return p;
    }
    return null;
  }

  // ---------- Sales / offtakes ----------
  const salesRows = Array.isArray(state.sales) ? state.sales : [];
  const soldOnDay = new Array(DAY_ROWS).fill(0);
  let birdsSoldTotal = 0, henRevenue = 0, otherSalesRevenue = 0;
  let eggRevLogged = 0, eggRowsLogged = 0, traysSoldLogged = 0, looseEggsSoldLogged = 0;
  salesRows.forEach((r) => {
    if (!r) return;
    const kind = saleKind(r.item);
    const q = num(r.qty), p = num(r.price);
    const line = q !== null && p !== null ? q * p : 0;
    if (kind === "bird") {
      if (q !== null && q > 0) {
        birdsSoldTotal += q;
        henRevenue += line;
        if (r.date && placement) {
          let idx = daysBetween(placement, r.date);
          if (idx !== null) {
            if (idx < 0) idx = 0;
            if (idx < DAY_ROWS) soldOnDay[idx] += q;
          }
        }
      }
    } else if (kind === "tray" || kind === "loose") {
      if (q !== null && q > 0) {
        eggRowsLogged++;
        eggRevLogged += line;
        if (kind === "tray") traysSoldLogged += q; else looseEggsSoldLogged += q;
      }
    } else {
      otherSalesRevenue += line;
    }
  });

  // ---------- Daily record ----------
  const daily = [];
  let cumMort = 0, cumCull = 0, cumSold = 0, cumFeed = 0, cumFeedCost = 0;
  let lastWeight = null;
  for (let i = 0; i < DAY_ROWS; i++) {
    const row = (state.daily && state.daily[i]) || {};
    const dayNo = i + 1;
    const batchWk = Math.floor(i / 7) + 1;
    const weekOfLife = startAge + batchWk;
    const date = dateOfDayNo(dayNo);
    const phase = phaseForWeek(weekOfLife);
    const fp = feedForWeek(weekOfLife);
    const feedType = fp ? fp.name : "";
    const feedPrice = fp ? num(fp.priceKg) : null;
    const feedKg = num(row.feedKg);
    const mort = num(row.mort);
    const culls = num(row.culls);
    const temp = num(row.temp);
    const weight = num(row.weight);
    const eggs = num(row.eggs);
    const broken = num(row.broken);
    const ratio = temp !== null && temp >= 30 ? hotRatio : normalRatio;
    const water = feedKg !== null && ratio !== null ? feedKg * ratio : null;

    cumMort += mort || 0;
    cumCull += culls || 0;
    cumSold += soldOnDay[i];
    cumFeed += feedKg || 0;
    const liveEnd = placed === null ? null : Math.max(0, placed - cumMort - cumCull - cumSold);
    const feedCost = feedKg !== null && feedPrice !== null ? feedKg * feedPrice : null;
    cumFeedCost += feedCost || 0;
    const sellable = eggs === null ? null : Math.max(0, eggs - (broken || 0));
    const hd = eggs !== null && liveEnd ? eggs / liveEnd : null;
    const feedPerBirdG = feedKg !== null && liveEnd ? (feedKg * 1000) / liveEnd : null;
    const feedPerEggG = feedKg !== null && eggs ? (feedKg * 1000) / eggs : null;
    if (weight !== null) lastWeight = weight;
    daily.push({
      dayNo, batchWk, weekOfLife, date, phase, feedType, feedPrice, feedKg, water,
      mort, culls, cumMort, cumCull, cumMortPct: placed ? cumMort / placed : null,
      liveEnd, eggs, broken, sellable, trays: sellable === null ? null : sellable / ept,
      hd, hh: null, feedPerBirdG, feedPerEggG, feedCost, cumFeed, cumFeedCost,
      feedUnpriced: feedKg !== null && feedKg > 0 && feedPrice === null,
      inLay: weekOfLife >= onsetWk, pastDepl: weekOfLife > depletionWk,
      weight, temp, soldToDate: cumSold,
      hasEntry: ["feedKg", "mort", "culls", "eggs", "broken", "weight", "temp"].some((k) => num(row[k]) !== null),
    });
  }

  // ---------- Birds at lay onset (for Hen-Housed %) ----------
  const onsetIdx = (onsetWk - 1 - startAge) * 7; // 0-based index of first in-lay day
  let birdsAtLayEst = null;
  if (placed !== null) {
    if (onsetIdx <= 0) birdsAtLayEst = placed;
    else if (onsetIdx - 1 < DAY_ROWS) birdsAtLayEst = daily[onsetIdx - 1].liveEnd;
  }
  const birdsAtLayOverride = num(s.birdsAtLayOverride);
  const birdsAtLay = birdsAtLayOverride !== null && birdsAtLayOverride > 0 ? birdsAtLayOverride : birdsAtLayEst;
  daily.forEach((d) => { d.hh = d.eggs !== null && birdsAtLay ? d.eggs / birdsAtLay : null; });

  // ---------- Weekly summary ----------
  const weeks = [];
  for (let w = 0; w < WEEK_ROWS; w++) {
    const a = w * 7, b = a + 7;
    const wk = { batchWk: w + 1, weekOfLife: startAge + w + 1, age: startAge + w };
    wk.startDate = dateOfDayNo(a + 1);
    wk.endDate = dateOfDayNo(b);
    wk.phase = phaseForWeek(wk.weekOfLife);
    const fp = feedForWeek(wk.weekOfLife);
    wk.feedType = fp ? fp.name : "";
    let feed = 0, feedCost = 0, water = 0, mort = 0, culls = 0, eggs = 0, broken = 0, sellable = 0;
    let eggDays = 0, eggBirdDays = 0, feedDays = 0, feedBirdDays = 0, tSum = 0, tN = 0, wt = null, any = false;
    for (let i = a; i < b && i < DAY_ROWS; i++) {
      const d = daily[i];
      if (d.hasEntry) any = true;
      feed += d.feedKg || 0; feedCost += d.feedCost || 0; water += d.water || 0;
      mort += d.mort || 0; culls += d.culls || 0;
      if (d.eggs !== null) { eggs += d.eggs; broken += d.broken || 0; sellable += d.sellable || 0; eggDays++; eggBirdDays += d.liveEnd || 0; }
      if (d.feedKg !== null) { feedDays++; feedBirdDays += d.liveEnd || 0; }
      if (d.temp !== null) { tSum += d.temp; tN++; }
      if (d.weight !== null) wt = d.weight;
    }
    const last = daily[Math.min(b, DAY_ROWS) - 1];
    wk.feed = feed; wk.feedCost = feedCost; wk.water = water; wk.mort = mort; wk.culls = culls;
    wk.eggs = eggs; wk.broken = broken; wk.sellable = sellable; wk.trays = sellable / ept;
    wk.eggDays = eggDays; wk.feedDays = feedDays;
    wk.liveEnd = last ? last.liveEnd : null;
    wk.cumMortPct = last ? last.cumMortPct : null;
    wk.hd = eggBirdDays ? eggs / eggBirdDays : null;
    wk.hh = eggDays && birdsAtLay ? eggs / (birdsAtLay * eggDays) : null;
    wk.feedPerBirdG = feedBirdDays ? (feed * 1000) / feedBirdDays : null;
    wk.feedPerEggG = eggs ? (feed * 1000) / eggs : null;
    wk.avgTemp = tN ? tSum / tN : null;
    wk.weight = wt;
    wk.hasData = any;
    weeks.push(wk);
  }

  // ---------- Totals ----------
  const sum = (k) => daily.reduce((a, d) => a + (d[k] || 0), 0);
  const sumMortality = sum("mort");
  const sumCulls = sum("culls");
  const totalFeed = sum("feedKg");
  const feedCostTotal = sum("feedCost");
  const unpricedFeedDays = daily.filter((d) => d.feedUnpriced).length;
  const unpricedFeedKg = daily.reduce((a, d) => a + (d.feedUnpriced ? (d.feedKg || 0) : 0), 0);
  const totalWater = sum("water");
  const totalEggs = sum("eggs");
  const totalBroken = daily.reduce((a, d) => a + (d.eggs !== null ? d.broken || 0 : 0), 0);
  const sellableEggs = daily.reduce((a, d) => a + (d.sellable || 0), 0);
  const trays = sellableEggs / ept;
  const eggDaysAll = daily.filter((d) => d.eggs !== null);
  const eggBirdDaysAll = eggDaysAll.reduce((a, d) => a + (d.liveEnd || 0), 0);
  const avgHD = eggBirdDaysAll ? totalEggs / eggBirdDaysAll : null;
  const avgHH = eggDaysAll.length && birdsAtLay ? totalEggs / (birdsAtLay * eggDaysAll.length) : null;
  const goodWeeks = weeks.filter((w) => w.hd !== null && w.eggDays >= 4);
  const hdWeeks = goodWeeks.length ? goodWeeks : weeks.filter((w) => w.hd !== null);
  const peakHD = hdWeeks.length ? Math.max(...hdWeeks.map((w) => w.hd)) : null;
  const peakWeek = peakHD === null ? null : (hdWeeks.find((w) => w.hd === peakHD) || {}).weekOfLife || null;
  const layDays = daily.filter((d) => d.inLay && d.feedKg !== null);
  const layFeedKg = layDays.reduce((a, d) => a + d.feedKg, 0);
  const layFeedBirdDays = layDays.reduce((a, d) => a + (d.liveEnd || 0), 0);
  const feedPerBirdLayG = layFeedBirdDays ? (layFeedKg * 1000) / layFeedBirdDays : null;
  const layEggsOnFeedDays = daily.filter((d) => d.inLay && d.feedKg !== null && d.eggs !== null).reduce((a, d) => a + d.eggs, 0);
  const layFeedForEggs = daily.filter((d) => d.inLay && d.feedKg !== null && d.eggs !== null).reduce((a, d) => a + d.feedKg, 0);
  const feedPerEggG = layEggsOnFeedDays ? (layFeedForEggs * 1000) / layEggsOnFeedDays : null;
  const weeksOfLay = Math.floor(daily.filter((d) => d.inLay && d.eggs !== null).length / 7);

  const totalPulletCost = placed !== null && num(s.costPerPullet) !== null ? placed * num(s.costPerPullet) : null;
  const opCostTotal = (state.costs || []).reduce((a, c) => {
    let v = num(c.amount);
    if (v === null || v === 0) {
      const d = String(c.description || "").replace(/,/g, "").trim();
      if (d && /^\d+(\.\d+)?$/.test(d)) v = num(d);
    }
    return a + (v || 0);
  }, 0);
  const totalCost = totalPulletCost === null && feedCostTotal === 0 && opCostTotal === 0
    ? null : (totalPulletCost || 0) + feedCostTotal + opCostTotal;

  // Egg revenue: logged egg sales if any, otherwise sellable eggs x price
  const trayP = num(s.trayPrice), eggP = num(s.eggPrice);
  let eggRevenue = null, eggRevenueSource = "";
  if (eggRowsLogged > 0) { eggRevenue = eggRevLogged; eggRevenueSource = "logged"; }
  else if (trayP !== null && trayP > 0) { eggRevenue = trays * trayP; eggRevenueSource = "tray"; }
  else if (eggP !== null && eggP > 0) { eggRevenue = sellableEggs * eggP; eggRevenueSource = "egg"; }
  const otherRevenue = num(s.otherRevenue) || 0;
  const totalRevenue = (eggRevenue || 0) + henRevenue + otherSalesRevenue + otherRevenue;
  const netProfit = totalCost === null ? null : totalRevenue - totalCost;
  const nonEggRevenue = henRevenue + otherSalesRevenue + otherRevenue;

  const costPerEgg = totalCost !== null && sellableEggs > 0 ? totalCost / sellableEggs : null;
  const costPerTray = totalCost !== null && trays > 0 ? totalCost / trays : null;
  const breakEvenTray = totalCost !== null && trays > 0 ? totalCost / trays : null;
  const breakEvenTrayNet = totalCost !== null && trays > 0 ? Math.max(0, totalCost - nonEggRevenue) / trays : null;
  const effTrayPrice = trayP !== null && trayP > 0 ? trayP : (eggP !== null && eggP > 0 ? eggP * ept : null);
  const breakEvenTrays = totalCost !== null && effTrayPrice ? Math.ceil(totalCost / effTrayPrice) : null;
  const breakEvenTraysNet = totalCost !== null && effTrayPrice ? Math.ceil(Math.max(0, totalCost - nonEggRevenue) / effTrayPrice) : null;

  const birdsAlive = placed === null ? null : Math.max(0, placed - sumMortality - sumCulls - birdsSoldTotal);
  const mortalityPct = placed ? sumMortality / placed : null;
  const lossPct = placed ? (sumMortality + sumCulls) / placed : null;

  // Current week of the cycle (from today's date)
  const today = todayIso || isoLocal(new Date());
  let currentWeek = null;
  if (placement) {
    const diff = daysBetween(placement, today);
    if (diff !== null && diff >= 0) currentWeek = Math.min(WEEK_ROWS, Math.floor(diff / 7) + 1);
  }

  const sizeTotals = {
    small: sum2("small"), medium: sum2("medium"), large: sum2("large"), xl: sum2("xl"),
  };
  function sum2(k) { return (state.daily || []).reduce((a, r) => a + (num(r && r[k]) || 0), 0); }

  // Stocking density
  const houseL = num(s.houseLengthM), houseW = num(s.houseWidthM);
  const houseArea = houseL && houseW && houseL > 0 && houseW > 0 ? houseL * houseW : null;
  const stockingDensity = placed !== null && houseArea ? placed / houseArea : null;
  const targetPeakHD = num(s.targetPeakHD);
  const targetFeedG = num(s.targetFeedG);

  const milestones = {
    onsetDate: wkStartDate(onsetWk), onsetBefore: onsetIdx <= 0 && !!placement,
    peakStartDate: wkStartDate(peakStartWk), peakEndDate: wkEndDate(peakEndWk),
    depletionDate: wkEndDate(depletionWk),
    onsetWk, peakStartWk, peakEndWk, depletionWk,
  };

  // ---------- Vaccination status ----------
  const hatchDate = placement ? addDays(placement, 1 - startAge * 7) : null;
  const vax = (state.vax || []).map((v) => {
    const wk = num(v.plannedWk);
    let plannedDate = null, before = false;
    if (placement && wk !== null) {
      plannedDate = addDays(placement, (wk - startAge) * 7 + 1);
      before = (wk - startAge) * 7 + 1 < 1;
    }
    let status = "";
    if (v.done) status = "done";
    else if (before) status = "before";
    else if (plannedDate) {
      const dd = daysBetween(today, plannedDate);
      if (dd < 0) status = "overdue"; else if (dd <= 7) status = "soon"; else status = "later";
    }
    return { ...v, plannedDate, before, status };
  });

  const activePhases = feed.filter((p) => p.used).map((p) => p.name).join(", ");

  return {
    phases, feed, daily, weeks, vax, milestones, hatchDate,
    sales: {
      birdsSoldTotal, henRevenue, otherSalesRevenue, eggRevenueLogged: eggRevLogged,
      eggRowsLogged, traysSoldLogged, looseEggsSoldLogged,
    },
    setup: {
      totalPulletCost, birdsAtLay, birdsAtLayEst, birdsAlive, sumMortality, sumCulls,
      mortalityPct, lossPct, totalEggs, totalBroken, brokenPct: totalEggs ? totalBroken / totalEggs : null,
      sellableEggs, trays, totalFeed, feedCostTotal, unpricedFeedDays, unpricedFeedKg, opCostTotal, totalCost,
      eggRevenue, eggRevenueSource, henRevenue, otherSalesRevenue, otherRevenue, totalRevenue, netProfit,
      costPerEgg, costPerTray, breakEvenTray, breakEvenTrays, breakEvenTrayNet, breakEvenTraysNet, nonEggRevenue, effTrayPrice,
      avgHD, avgHH, peakHD, peakWeek, currentWeek, weeksOfLay,
      feedPerBirdLayG, feedPerEggG, totalWater, lastWeight,
      profitMargin: totalRevenue ? (netProfit === null ? null : netProfit / totalRevenue) : null,
      eggsPerHenHoused: birdsAtLay ? totalEggs / birdsAtLay : null,
      activePhases, stockingDensity, houseArea, sizeTotals,
      peakVsTarget: peakHD !== null && targetPeakHD !== null ? peakHD * 100 - targetPeakHD : null,
      feedVsTarget: feedPerBirdLayG !== null && targetFeedG !== null ? feedPerBirdLayG - targetFeedG : null,
      eptUsed: ept, daysRecorded: daily.filter((d) => d.hasEntry).length,
    },
  };
}


return { recompute, DAY_ROWS, WEEK_ROWS, VAX_ROWS, MED_ROWS, COST_ROWS, SALE_ROWS, BREEDS, SALE_ITEMS, saleKind, standardVaxSchedule, defaultPhases, defaultFeed, LAYER_MEDS, COST_CATEGORIES };
})();

