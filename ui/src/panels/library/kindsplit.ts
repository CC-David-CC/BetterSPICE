// Part-number rules that split one catalog kind over several library groups (no imports, so tests can load it).

/** The fields of a catalog model the split reads. */
export interface SplitModel { mpn: string; desc: string; file?: string }

/** TVS diode families (zener kind): SMAJ, SMBJ, SMCJ, SMDJ, P4SMA, P6SMB, P6KE, 1.5KE, 1SMA / 1SMB ..A, 1PMT, 3SMC,
 *  SA / SAC, SMF, Vishay TPSMx, ST SM6T / SM15T, 5KP / 15KP, SMLJ, LCE, BZW04 / BZW06, Panjit P6AFC, Wurth WE-TVS
 *  (TVSP_ / TVS_), onsemi NUP arrays and NZQA, "...tvs" model names. */
export const TVS_MPN = /^(sz)?(smaj|smbj|smcj|smdj|p4sma|p6smb|p6ke|p6ka|p6afc|1\.?5ke|1p5ke|1\.?5smc|1sm[ab]\d+([._v]\d+)?c?a|1pmt|3smc|sm6t|sm15t|5kp|15kp|smlj|lce\d|bzw0[46]|sa\d+([._v]\d+)?c?a(?![0-9])|sac\d|smf\d|tpsm[abcp]|tvs(?!op)|nup\d|nzqa|ptvs)|tvs$/i;
/** ESD protection diodes (zener kind): onsemi ESDxx, Nexperia PESD, ESDR / ESDM, TI TPDxx. */
export const ESD_MPN = /^(sz)?(esd\d|esdr\d|esdm\d|pesd|tpd\d)/i;

/** The group of a zener-kind model: ESD protection, TVS, or a zener (the catalog files TVS and ESD diodes under zener:
 *  avalanche diodes with BV / IBV). */
export function zenerGroup(m: SplitModel): string {
  const f = (m.file ?? '').toLowerCase(), d = m.desc.toLowerCase();
  if (ESD_MPN.test(m.mpn) || /\besd protection\b/.test(d)) return 'protection/esd';
  if (TVS_MPN.test(m.mpn) || /(^|[/_-])(we-)?tvs/.test(f) || /\btvs\b|transient voltage suppress/.test(d)) return 'protection/tvs';
  return 'diodes/zener';
}

/** AVX / Kyocera tantalum, polymer and niobium oxide capacitor codes: series, case letter, capacitance code, tolerance,
 *  voltage (TAJA106K010R, TACH226K004R, TPSW476K010R0125, TCJA106K010R0300, NOJA106K006R). */
export const CAP_MPN = /^(ta[a-z]|tp[a-z]|tc[a-z]|th[a-z]|tr[a-z]|tl[a-z]|no[a-z])[a-z]?\d{3}[kmj]\d{3}/i;
