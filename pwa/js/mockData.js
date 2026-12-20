import { getDemoDbRaw, setDemoDbRaw, clearDemoDb, getSession } from './storage.js';
import { buildNameKeys, normalizeBeltPreview } from './spreadsheetParser.js';
import { mergeStudentObjects } from './studentDuplicates.js';

export const PASSAPORTO_OPTIONS = [
  'Consegnato in palestra',
  'Da consegnare in palestra',
  'Pagato (in arrivo)',
  'Da richiedere',
  'Da rinnovare',
  'In attesa verifica'
];

export const LIBRETA_ITFU_OPTIONS = [
  'Entregada',
  'En trámite / Pedida',
  'Falta traer',
  'Pedir nueva',
  'Renovar'
];

export const SEDES = ["Paso Pa'Lante", 'Panta Sport', 'Gold Star Gym'];

export const ATTENDANCE_GROUPS = [
  { id: 'PPL_KIDS', label: "Paso Pa'Lante · Bambini 17:30", sede: "Paso Pa'Lante", days: [1, 3] },
  { id: 'PPL_JUNIOR', label: "Paso Pa'Lante · Ragazzi 18:30", sede: "Paso Pa'Lante", days: [1, 3] },
  { id: 'PPL_ADULTI', label: "Paso Pa'Lante · Adulti 19:30", sede: "Paso Pa'Lante", days: [1, 3] },
  { id: 'PANTA_UNICO', label: 'Panta Sport · Gruppo Unico 18:00', sede: 'Panta Sport', days: [2, 4] },
  { id: 'GSG_BABY', label: 'Gold Star Gym · Baby 17:00', sede: 'Gold Star Gym', days: [2, 4] },
  { id: 'GSG_KIDS', label: 'Gold Star Gym · Kids 18:00', sede: 'Gold Star Gym', days: [2, 4] },
  { id: 'GSG_ADULTI', label: 'Gold Star Gym · Adulti 19:15', sede: 'Gold Star Gym', days: [2, 4] },
  { id: 'GSG_AGON', label: 'Gold Star Gym · Agonisti 20:30', sede: 'Gold Star Gym', days: [5] }
];

function todayIsoRome() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Rome',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    return `${map.year}-${map.month}-${map.day}`;
  } catch (_) {
    return new Date().toISOString().slice(0, 10);
  }
}

function nowFormattedIt() {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

function suggestGroupId(dateStr) {
  const d = new Date(dateStr + 'T18:00:00');
  const dow = d.getDay();
  if (dow === 1 || dow === 3) return 'PPL_JUNIOR';
  if (dow === 2 || dow === 4) return 'GSG_KIDS';
  if (dow === 5) return 'GSG_AGON';
  return 'PPL_KIDS';
}

function createInitialDb() {
  const today = todayIsoRome();
  const students = [
    {
      id: 'AR-001',
      cognomeNome: 'Rossi Lorenzo',
      nomeBreve: 'Lorenzo',
      sede: "Paso Pa'Lante",
      turno: 'PPL_KIDS',
      grado: '8° Kup (Gialla)',
      stato: 'Attivo',
      modalitaPagamento: 'Trimestral',
      dataDiNascita: '14/05/2017',
      eta: 9,
      codiceFiscale: 'RSSLNZ17E14A390X',
      cellulare: '39000111001',
      contattoEmergenza: 'Madre Elena · 39000111001',
      saluteNoteMediche: 'Asma lieve da sforzo (porta inalatore nello zaino).',
      indirizzo: 'Via Roma 12, Arezzo',
      certificatoMedico: 'Consegnato (valido 09/2027)',
      tesseramentoUisp: 'Attivo 2026/27',
      statoQuota: 'Al día',
      noteFamiglia: 'Fratello di Matteo Rossi (Famiglia Rossi).',
      passaportoSportivo: 'Consegnato in palestra',
      certOk: true,
      asdSemaforo: { tesseraOk: true, certOk: true, ammissioneOk: true }
    },
    {
      id: 'AR-002',
      cognomeNome: 'Rossi Matteo',
      nomeBreve: 'Matteo',
      sede: "Paso Pa'Lante",
      turno: 'PPL_JUNIOR',
      grado: '6° Kup (Verde)',
      stato: 'Attivo',
      modalitaPagamento: 'Trimestral',
      dataDiNascita: '03/11/2014',
      eta: 12,
      codiceFiscale: 'RSSMTT14S03A390Y',
      cellulare: '39000111001',
      contattoEmergenza: 'Madre Elena · 39000111001',
      saluteNoteMediche: 'Nessuna patologia dichiarata.',
      indirizzo: 'Via Roma 12, Arezzo',
      certificatoMedico: 'Consegnato (valido 09/2027)',
      tesseramentoUisp: 'Attivo 2026/27',
      statoQuota: 'Vencida',
      noteFamiglia: 'Famiglia Rossi.',
      passaportoSportivo: 'Consegnato in palestra',
      certOk: true,
      asdSemaforo: { tesseraOk: true, certOk: true, ammissioneOk: true }
    },
    {
      id: 'AR-003',
      cognomeNome: 'Bianchi Sofia',
      nomeBreve: 'Sofia',
      sede: "Paso Pa'Lante",
      turno: 'PPL_JUNIOR + GSG_AGON',
      grado: '4° Kup (Blu)',
      stato: 'Attivo',
      modalitaPagamento: 'Mensual',
      dataDiNascita: '22/02/2013',
      eta: 13,
      codiceFiscale: 'BNCSFO13B62A390K',
      cellulare: '39000111003',
      contattoEmergenza: 'Padre Marco · 39000111004',
      saluteNoteMediche: 'Allergia alle arachidi.',
      indirizzo: 'Via Cavour 45, Arezzo',
      certificatoMedico: 'Da rinnovare entro 15 gg',
      tesseramentoUisp: 'Attivo 2026/27',
      statoQuota: 'Este mes',
      noteFamiglia: 'Turno doppio agonisti.',
      passaportoSportivo: 'Da consegnare in palestra',
      certOk: false,
      asdSemaforo: { tesseraOk: true, certOk: false, ammissioneOk: true }
    },
    {
      id: 'AR-004',
      cognomeNome: 'Conti Davide',
      nomeBreve: 'Davide',
      sede: "Paso Pa'Lante",
      turno: 'PPL_ADULTI',
      grado: '1° Dan',
      stato: 'Attivo',
      modalitaPagamento: 'Semestral',
      dataDiNascita: '19/08/1995',
      eta: 31,
      codiceFiscale: 'CNTDVD95M19A390P',
      cellulare: '39000111005',
      contattoEmergenza: 'Compagna Giulia · 39000111006',
      saluteNoteMediche: 'Nessuna nota.',
      indirizzo: 'Via Crispi 8, Arezzo',
      certificatoMedico: 'Consegnato (valido 05/2027)',
      tesseramentoUisp: 'Attivo 2026/27',
      statoQuota: 'Al día',
      noteFamiglia: 'Aiuto istruttore occasionale.',
      passaportoSportivo: 'Consegnato in palestra',
      certOk: true,
      asdSemaforo: { tesseraOk: true, certOk: true, ammissioneOk: true }
    },
    {
      id: 'AR-005',
      cognomeNome: 'Moretti Chiara',
      nomeBreve: 'Chiara',
      sede: 'Panta Sport',
      turno: 'PANTA_UNICO',
      grado: '10° Kup (Bianca)',
      stato: 'Attivo',
      modalitaPagamento: 'Pack Base',
      dataDiNascita: '10/01/2016',
      eta: 10,
      codiceFiscale: 'MRTCHR16A50A390Z',
      cellulare: '39000111007',
      contattoEmergenza: 'Padre Luca · 39000111007',
      saluteNoteMediche: 'Celiachia (informazione generale).',
      indirizzo: 'Via Guido Monaco 31, Arezzo',
      certificatoMedico: 'Da consegnare entro 10 gg',
      tesseramentoUisp: 'In attesa',
      statoQuota: 'Al día',
      noteFamiglia: 'Dobok ordinato taglia 140.',
      passaportoSportivo: 'Pagato (in arrivo)',
      certOk: false,
      asdSemaforo: { tesseraOk: false, certOk: false, ammissioneOk: true }
    },
    {
      id: 'AR-006',
      cognomeNome: 'Ferrari Tommaso',
      nomeBreve: 'Tommaso',
      sede: 'Gold Star Gym',
      turno: 'GSG_KIDS',
      grado: '7° Kup (Gialla/Verde)',
      stato: 'Attivo',
      modalitaPagamento: 'Mensual',
      dataDiNascita: '27/06/2015',
      eta: 11,
      codiceFiscale: 'FRRTMS15H27A390L',
      cellulare: '39000111008',
      contattoEmergenza: 'Madre Sara · 39000111008',
      saluteNoteMediche: 'Nessuna.',
      indirizzo: 'Viale Mecenate 19, Arezzo',
      certificatoMedico: 'Consegnato (valido 11/2027)',
      tesseramentoUisp: 'Attivo 2026/27',
      statoQuota: 'Vencida',
      noteFamiglia: 'Paga in reception palestra.',
      passaportoSportivo: 'Da richiedere',
      certOk: true,
      asdSemaforo: { tesseraOk: true, certOk: true, ammissioneOk: true }
    },
    {
      id: 'AR-007',
      cognomeNome: 'Esposito Martina',
      nomeBreve: 'Martina',
      sede: 'Gold Star Gym',
      turno: 'GSG_ADULTI',
      grado: '5° Kup (Verde/Blu)',
      stato: 'Attivo',
      modalitaPagamento: 'Trimestral',
      dataDiNascita: '05/03/2001',
      eta: 25,
      codiceFiscale: 'SPSMTN01C45A390B',
      cellulare: '39000111009',
      contattoEmergenza: 'Madre Paola · 39000111010',
      saluteNoteMediche: 'Pregressa distorsione caviglia dx.',
      indirizzo: 'Via Margaritone 4, Arezzo',
      certificatoMedico: 'Consegnato (valido 08/2027)',
      tesseramentoUisp: 'Attivo 2026/27',
      statoQuota: 'Próximo mes',
      noteFamiglia: '—',
      passaportoSportivo: 'Consegnato in palestra',
      certOk: true,
      asdSemaforo: { tesseraOk: true, certOk: true, ammissioneOk: true }
    },
    {
      id: 'AR-008',
      cognomeNome: 'Galli Alessandro',
      nomeBreve: 'Alessandro',
      sede: "Paso Pa'Lante",
      turno: 'PPL_KIDS',
      grado: '9° Kup (Bianca/Gialla)',
      stato: 'Attivo',
      modalitaPagamento: 'Mensual',
      dataDiNascita: '11/09/2018',
      eta: 8,
      codiceFiscale: 'GLLLSN18P11A390D',
      cellulare: '39000111011',
      contattoEmergenza: 'Padre Andrea · 39000111011',
      saluteNoteMediche: 'Nessuna.',
      indirizzo: 'Via Veneto 72, Arezzo',
      certificatoMedico: 'Consegnato (valido 10/2027)',
      tesseramentoUisp: 'Attivo 2026/27',
      statoQuota: 'Al día',
      noteFamiglia: '—',
      passaportoSportivo: 'In attesa verifica',
      certOk: true,
      asdSemaforo: { tesseraOk: true, certOk: true, ammissioneOk: false }
    },
    {
      id: 'AR-009',
      cognomeNome: 'Rinaldi Greta',
      nomeBreve: 'Greta',
      sede: 'Gold Star Gym',
      turno: 'GSG_BABY',
      grado: '10° Kup (Bianca)',
      stato: 'Attivo',
      modalitaPagamento: 'Mensual',
      dataDiNascita: '02/12/2020',
      eta: 6,
      codiceFiscale: 'RNLGRT20T42A390M',
      cellulare: '39000111012',
      contattoEmergenza: 'Madre Laura · 39000111012',
      saluteNoteMediche: 'Nessuna.',
      indirizzo: 'Via Petrarca 3, Arezzo',
      certificatoMedico: 'Esente 0-6 anni',
      tesseramentoUisp: 'Attivo 2026/27',
      statoQuota: 'Al día',
      noteFamiglia: '—',
      passaportoSportivo: 'Da richiedere',
      certOk: true,
      asdSemaforo: { tesseraOk: true, certOk: true, ammissioneOk: true }
    },
    {
      id: 'AR-010',
      cognomeNome: 'Lombardi Niccolò',
      nomeBreve: 'Niccolò',
      sede: 'Panta Sport',
      turno: 'PANTA_UNICO',
      grado: '3° Kup (Blu/Rossa)',
      stato: 'Attivo',
      modalitaPagamento: 'Mensual',
      dataDiNascita: '17/04/2012',
      eta: 14,
      codiceFiscale: 'LMBNCL12D17A390N',
      cellulare: '39000111013',
      contattoEmergenza: 'Padre Fabio · 39000111013',
      saluteNoteMediche: 'Occhiali protettivi in combattimento.',
      indirizzo: 'Via San Lorentino 18, Arezzo',
      certificatoMedico: 'Consegnato (valido 06/2027)',
      tesseramentoUisp: 'Attivo 2026/27',
      statoQuota: 'Este mes',
      noteFamiglia: '—',
      passaportoSportivo: 'Da rinnovare',
      certOk: true,
      asdSemaforo: { tesseraOk: true, certOk: true, ammissioneOk: true }
    },
    {
      id: 'AR-011',
      cognomeNome: 'Marini Giulia',
      nomeBreve: 'Giulia',
      sede: "Paso Pa'Lante",
      turno: 'PPL_ADULTI',
      grado: '2° Dan',
      stato: 'Istruttrice',
      modalitaPagamento: 'Esente',
      dataDiNascita: '08/07/1998',
      eta: 28,
      codiceFiscale: 'MRNGLI98L48A390R',
      cellulare: '39000111014',
      contattoEmergenza: 'Famiglia Marini · 39000111015',
      saluteNoteMediche: 'Nessuna.',
      indirizzo: 'Via Trento 9, Arezzo',
      certificatoMedico: 'Consegnato (agonistico)',
      tesseramentoUisp: 'Attivo 2026/27',
      statoQuota: 'Esente',
      noteFamiglia: 'Istruttrice supporto corsi kids.',
      passaportoSportivo: 'Consegnato in palestra',
      certOk: true,
      asdSemaforo: { tesseraOk: true, certOk: true, ammissioneOk: true }
    },
    {
      id: 'AR-012',
      cognomeNome: 'Fontana Edoardo',
      nomeBreve: 'Edoardo',
      sede: 'Gold Star Gym',
      turno: 'GSG_KIDS',
      grado: '8° Kup (Gialla)',
      stato: 'Inattivo',
      modalitaPagamento: 'Mensual',
      dataDiNascita: '30/10/2015',
      eta: 11,
      codiceFiscale: 'FNTDRD15R30A390Q',
      cellulare: '39000111016',
      contattoEmergenza: 'Madre Silvia · 39000111016',
      saluteNoteMediche: 'Nessuna.',
      indirizzo: 'Via Chiarini 20, Arezzo',
      certificatoMedico: 'Scaduto',
      tesseramentoUisp: 'Scaduto',
      statoQuota: 'Sospeso',
      noteFamiglia: 'Pausa fino a gennaio.',
      passaportoSportivo: 'Da consegnare in palestra',
      certOk: false,
      asdSemaforo: { tesseraOk: false, certOk: false, ammissioneOk: true }
    }
  ];

  const cuotasAlumnos = [
    { id: 'AR-001', alumno: 'Rossi Lorenzo', dojang: "Paso Pa'Lante", familia: 'Rossi', modalidad: 'Trimestral', cuotaMensual: 55, pagadoHasta: 'Dic 2026', proximoCobro: 'Ene 2027', estado: 'Activo' },
    { id: 'AR-002', alumno: 'Rossi Matteo', dojang: "Paso Pa'Lante", familia: 'Rossi', modalidad: 'Trimestral', cuotaMensual: 50, pagadoHasta: 'Nov 2026', proximoCobro: 'Nov 2026', estado: 'Pendiente' },
    { id: 'AR-003', alumno: 'Bianchi Sofia', dojang: "Paso Pa'Lante", familia: '—', modalidad: 'Mensual', cuotaMensual: 60, pagadoHasta: 'Nov 2026', proximoCobro: 'Dic 2026', estado: 'Activo' },
    { id: 'AR-004', alumno: 'Conti Davide', dojang: "Paso Pa'Lante", familia: '—', modalidad: 'Semestral', cuotaMensual: 55, pagadoHasta: 'Feb 2027', proximoCobro: 'Mar 2027', estado: 'Activo' },
    { id: 'AR-005', alumno: 'Moretti Chiara', dojang: 'Panta Sport', familia: '—', modalidad: 'Pack Base', cuotaMensual: 55, pagadoHasta: 'Dic 2026', proximoCobro: 'Ene 2027', estado: 'Activo' },
    { id: 'AR-006', alumno: 'Ferrari Tommaso', dojang: 'Gold Star Gym', familia: '—', modalidad: 'Mensual', cuotaMensual: 55, pagadoHasta: 'Oct 2026', proximoCobro: 'Nov 2026', estado: 'Pendiente' },
    { id: 'AR-007', alumno: 'Esposito Martina', dojang: 'Gold Star Gym', familia: '—', modalidad: 'Trimestral', cuotaMensual: 55, pagadoHasta: 'Dic 2026', proximoCobro: 'Ene 2027', estado: 'Activo' },
    { id: 'AR-008', alumno: 'Galli Alessandro', dojang: "Paso Pa'Lante", familia: '—', modalidad: 'Mensual', cuotaMensual: 55, pagadoHasta: 'Dic 2026', proximoCobro: 'Mensual', estado: 'Activo' },
    { id: 'AR-009', alumno: 'Rinaldi Greta', dojang: 'Gold Star Gym', familia: '—', modalidad: 'Mensual', cuotaMensual: 50, pagadoHasta: 'Dic 2026', proximoCobro: 'Ene 2027', estado: 'Activo' },
    { id: 'AR-010', alumno: 'Lombardi Niccolò', dojang: 'Panta Sport', familia: '—', modalidad: 'Mensual', cuotaMensual: 55, pagadoHasta: 'Nov 2026', proximoCobro: 'Dic 2026', estado: 'Activo' }
  ];

  const planesActivos = [
    {
      codigo: 'PACK_BASE',
      nombreIt: 'Pack Iniziale + Dobok + UISP',
      tipo: 'Pack Iniziale',
      sede: 'Tutte',
      meses: 1,
      incluyeDobok: true,
      incluyePassaporto: true,
      precioInd: 135,
      precioFam2: 125,
      precioFam3: 115,
      parteCuota: 75,
      parteDobok: 60
    },
    {
      codigo: 'MENSILE',
      nombreIt: 'Abbonamento Mensile',
      tipo: 'Abbonamento',
      sede: 'Tutte',
      meses: 1,
      incluyeDobok: false,
      incluyePassaporto: false,
      precioInd: 55,
      precioFam2: 50,
      precioFam3: 45,
      parteCuota: 55,
      parteDobok: 0
    },
    {
      codigo: 'TRIMESTRALE',
      nombreIt: 'Abbonamento Trimestrale (3 mesi)',
      tipo: 'Abbonamento',
      sede: 'Tutte',
      meses: 3,
      incluyeDobok: false,
      incluyePassaporto: false,
      precioInd: 150,
      precioFam2: 135,
      precioFam3: 120,
      parteCuota: 150,
      parteDobok: 0
    },
    {
      codigo: 'SEMESTRALE',
      nombreIt: 'Abbonamento Semestrale (6 mesi)',
      tipo: 'Abbonamento',
      sede: 'Tutte',
      meses: 6,
      incluyeDobok: false,
      incluyePassaporto: false,
      precioInd: 280,
      precioFam2: 255,
      precioFam3: 230,
      parteCuota: 280,
      parteDobok: 0
    },
    {
      codigo: 'PASSAPORTO_UISP',
      nombreIt: 'Tesseramento UISP / Passaporto',
      tipo: 'Federativo',
      sede: 'Tutte',
      meses: 0,
      incluyeDobok: false,
      incluyePassaporto: true,
      precioInd: 30,
      precioFam2: 30,
      precioFam3: 30,
      parteCuota: 30,
      parteDobok: 0
    }
  ];

  const cuentas = {
    'Cuenta ASD': 1420,
    Efectivo: 385,
    'Banco Personal': 610,
    updatedAt: nowFormattedIt()
  };

  const compromisos = [
    { cuenta: 'Fondo Examen Dic', saldo: 450, updatedAt: nowFormattedIt(), notas: 'Apartado certificados y cinturones' },
    { cuenta: 'Alquiler Sala Dic', saldo: 320, updatedAt: nowFormattedIt(), notas: "Paso Pa'Lante" },
    { cuenta: 'Stock Dobok Argentina', saldo: 180, updatedAt: nowFormattedIt(), notas: 'Pendiente cierre envío' }
  ];

  const movimientos = [
    { row: 14, fecha: '05/12/2026 19:40', alumnoId: 'AR-004', alumno: 'Conti Davide', sede: "Paso Pa'Lante", tipo: 'ABBONAMENTO: Abbonamento Semestrale (6 mesi)', importe: 280, metodo: 'Bonifico', detalle: 'Cobertura hasta Feb 2027', mesCompetencia: 'Diciembre 2026' },
    { row: 13, fecha: '04/12/2026 18:15', alumnoId: 'AR-005', alumno: 'Moretti Chiara', sede: 'Panta Sport', tipo: 'DOBOK: Pack Iniziale', importe: 60, metodo: 'Contanti', detalle: 'Dobok incluido en PACK_BASE', mesCompetencia: 'Diciembre 2026' },
    { row: 12, fecha: '04/12/2026 18:15', alumnoId: 'AR-005', alumno: 'Moretti Chiara', sede: 'Panta Sport', tipo: 'ABBONAMENTO: Pack Iniziale (Cuota + UISP)', importe: 75, metodo: 'Contanti', detalle: 'Cobertura hasta Dic 2026', mesCompetencia: 'Diciembre 2026' },
    { row: 11, fecha: '02/12/2026 20:10', alumnoId: 'CAJA', alumno: '—', sede: 'Arezzo', tipo: 'GASTO: Materiale didattico', importe: -45, metodo: 'Contanti', detalle: 'Coni e nastri allenamento', mesCompetencia: 'Diciembre 2026' }
  ];

  const pendingTrials = [
    {
      provaId: 'PRV-2026-014',
      timestamp: `${today}T11:20:00`,
      stato: 'Prenotata',
      perChi: 'Minorenne',
      nomeAllievo: 'De Luca Gabriele',
      eta: '9',
      fasciaEta: 'Bambini 7-10',
      sedeScelta: "Paso Pa'Lante",
      turnoOrario: 'Lun/Mer 17:30',
      telefono: '39000222001',
      genitoreTutore: 'Madre Francesca',
      note: 'Prima esperienza arti marziali',
      noteInterne: 'Confirmado por WhatsApp'
    },
    {
      provaId: 'PRV-2026-015',
      timestamp: `${today}T14:05:00`,
      stato: 'Prenotata',
      perChi: 'Minorenne',
      nomeAllievo: 'Santoro Beatrice',
      eta: '12',
      fasciaEta: 'Ragazzi 11-14',
      sedeScelta: 'Gold Star Gym',
      turnoOrario: 'Mar/Gio 18:00',
      telefono: '39000222002',
      genitoreTutore: 'Padre Stefano',
      note: 'Ha già fatto ginnastica',
      noteInterne: ''
    },
    {
      provaId: 'PRV-2026-016',
      timestamp: '2026-12-04T18:30:00',
      stato: 'Provato',
      perChi: 'Maggiorenne',
      nomeAllievo: 'Pellegrini Marco',
      eta: '27',
      fasciaEta: 'Adulti 15+',
      sedeScelta: "Paso Pa'Lante",
      turnoOrario: 'Lun/Mer 19:30',
      telefono: '39000222003',
      genitoreTutore: '',
      note: 'Interessato a iscrizione gennaio',
      noteInterne: 'Enviar link iscrizione_form'
    },
    {
      provaId: 'PRV-2026-013',
      timestamp: '2026-12-03T17:10:00',
      stato: 'Iscritto ✅',
      perChi: 'Minorenne',
      nomeAllievo: 'Ferri Giulia',
      eta: '8',
      fasciaEta: 'Bambini 7-10',
      sedeScelta: 'Panta Sport',
      turnoOrario: 'Mar/Gio 17:30',
      telefono: '39000222004',
      genitoreTutore: 'Madre Chiara',
      note: 'Open Day dicembre',
      noteInterne: 'Inscripta con Pack Base'
    },
    {
      provaId: 'PRV-2026-012',
      timestamp: '2026-12-01T16:40:00',
      stato: 'Iscritto ✅',
      perChi: 'Minorenne',
      nomeAllievo: 'Marino Edoardo',
      eta: '10',
      fasciaEta: 'Bambini 7-10',
      sedeScelta: 'Gold Star Gym',
      turnoOrario: 'Lun/Mer 17:00',
      telefono: '39000222005',
      genitoreTutore: 'Padre Luca',
      note: 'Vio volante en zona Saione',
      noteInterne: 'Inscripto Mensile'
    },
    {
      provaId: 'PRV-2026-011',
      timestamp: '2026-11-29T10:50:00',
      stato: 'Provato',
      perChi: 'Maggiorenne',
      nomeAllievo: 'Serra Matteo',
      eta: '22',
      fasciaEta: 'Adulti 15+',
      sedeScelta: 'Gold Star Gym',
      turnoOrario: 'Mar/Gio 19:30',
      telefono: '39000222006',
      genitoreTutore: '',
      note: 'Vio afiche cercano gimnasio',
      noteInterne: 'Pendiente confirmar horario'
    }
  ];

  const ym = today.slice(0, 7);
  const presenze = [
    { dateStr: `${ym}-02`, groupId: 'PPL_JUNIOR', id: 'AR-002', name: 'Rossi Matteo', status: 'NO', note: '' },
    { dateStr: `${ym}-04`, groupId: 'PPL_JUNIOR', id: 'AR-002', name: 'Rossi Matteo', status: 'NO', note: '' },
    { dateStr: `${ym}-02`, groupId: 'PPL_JUNIOR', id: 'AR-003', name: 'Bianchi Sofia', status: 'SÍ', note: '' },
    { dateStr: `${ym}-04`, groupId: 'PPL_JUNIOR', id: 'AR-003', name: 'Bianchi Sofia', status: 'SÍ', note: '' },
    { dateStr: `${ym}-03`, groupId: 'GSG_KIDS', id: 'AR-006', name: 'Ferrari Tommaso', status: 'NO', note: '' },
    { dateStr: `${ym}-05`, groupId: 'GSG_KIDS', id: 'AR-006', name: 'Ferrari Tommaso', status: 'NO', note: '' },
    { dateStr: `${ym}-02`, groupId: 'PPL_KIDS', id: 'AR-001', name: 'Rossi Lorenzo', status: 'SÍ', note: '' },
    { dateStr: `${ym}-04`, groupId: 'PPL_KIDS', id: 'AR-001', name: 'Rossi Lorenzo', status: 'SÍ', note: '' },
    { dateStr: `${ym}-02`, groupId: 'PPL_KIDS', id: 'AR-008', name: 'Galli Alessandro', status: 'SÍ', note: '' },
    { dateStr: `${ym}-04`, groupId: 'PPL_KIDS', id: 'AR-008', name: 'Galli Alessandro', status: 'NO', note: '' },
    { dateStr: today, groupId: 'PPL_KIDS', id: 'AR-001', name: 'Rossi Lorenzo', status: 'SÍ', note: '' }
  ];

  const examen = {
    evento: {
      fecha: '2026-12-19',
      evento: 'Esame di Cintura — Dicembre 2026',
      sede: "Paso Pa'Lante",
      tarifaExamen: 50,
      partePablo: 30,
      parteChs: 20,
      tarifaPassaporto: 30,
      estado: 'Abierto',
      gruppiOrari: '15:30 Bambini · 17:00 Ragazzi/Adulti',
      scadenzaIscrizioni: '15/12/2026',
      notePubbliche: 'Dobok pulito, cintura e protezioni.',
      asdLegal: {
        name: 'TAEKWONDO ITALIA A.S.D.',
        fullName: 'Taekwondo Italia Associazione Sportiva Dilettantistica',
        address: 'Sede Legale — Arezzo (AR)',
        cf: '92103460512',
        uispCode: 'L012564',
        rasdId: '02119453',
        email: 'segreteria@example.org'
      }
    },
    gastos: [
      { row: 5, concepto: 'Alquiler salón examen', categoria: 'Salón', costo: 90, notas: "Paso Pa'Lante" },
      { row: 6, concepto: 'Cinturones y diplomas', categoria: 'Material', costo: 65, notas: 'Stock + impresión' }
    ],
    candidatos: [
      {
        idAlumno: 'AR-001',
        alumno: 'Rossi Lorenzo',
        sede: "Paso Pa'Lante",
        grupo: '15:30 Bambini',
        gradoActual: '8° Kup (Gialla)',
        gradoAspira: '7° Kup (Gialla/Verde)',
        planilla: 'SÍ',
        pagado: 'SÍ',
        passaporto: 'NO',
        passaportoStu: 'Consegnato in palestra',
        total: 50,
        clases: 18,
        certOk: true,
        seguroUisp: 'In regola',
        asd: { status: 'ok', motivo: '' },
        aprobado: 'Pendiente',
        firmaCartacea: 'SÍ',
        hasDomanda: true,
        domanda: {
          domandaId: 'DOM-2026-001',
          timestamp: '2026-12-01 18:10',
          cognome: 'Rossi',
          nome: 'Lorenzo',
          sesso: 'M',
          codiceFiscale: 'RSSLNZ16B12A390X',
          luogoNascita: 'Arezzo',
          provNascita: 'AR',
          dataNascita: '12/02/2016',
          resVia: 'Via Roma 10',
          resComune: 'Arezzo',
          resCap: '52100',
          resProv: 'AR',
          cellulare: '39000111001',
          email: 'demo.famiglia1@example.org',
          contattoEmergenza: 'Madre Elena · 39000111001',
          certTipo: 'Non agonistico',
          certScadenza: '30/06/2027',
          certUploaded: false,
          certDriveUrl: '',
          giaUisp: false,
          uispDettaglio: '',
          genNome: 'Rossi Elena',
          genParentela: 'Madre',
          genCf: 'RSSLNE85M41A390K',
          genCell: '39000111001',
          genEmail: 'demo.famiglia1@example.org',
          modalitaPagamento: 'Contanti',
          fotoConsent: true,
          consensiAudit: 'v2026-demo',
          firmaCartacea: true,
          domandaPdfUrl: ''
        },
        notas: ''
      },
      {
        idAlumno: 'AR-002',
        alumno: 'Rossi Matteo',
        sede: "Paso Pa'Lante",
        grupo: '17:00 Ragazzi',
        gradoActual: '6° Kup (Verde)',
        gradoAspira: '5° Kup (Verde/Blu)',
        planilla: 'SÍ',
        pagado: 'NO',
        passaporto: 'NO',
        passaportoStu: 'Da consegnare in palestra',
        total: 50,
        clases: 14,
        certOk: false,
        seguroUisp: 'Pendiente',
        asd: { status: 'pending', motivo: 'cert. medico' },
        aprobado: 'Pendiente',
        firmaCartacea: 'NO',
        hasDomanda: true,
        domanda: {
          domandaId: 'DOM-2026-002',
          timestamp: '2026-12-02 19:20',
          cognome: 'Rossi',
          nome: 'Matteo',
          sesso: 'M',
          codiceFiscale: 'RSSMTT14D05A390Y',
          luogoNascita: 'Arezzo',
          provNascita: 'AR',
          dataNascita: '05/04/2014',
          resVia: 'Via Roma 10',
          resComune: 'Arezzo',
          resCap: '52100',
          resProv: 'AR',
          cellulare: '39000111001',
          email: 'demo.famiglia1@example.org',
          contattoEmergenza: 'Madre Elena · 39000111001',
          certTipo: 'Non agonistico',
          certScadenza: '',
          certUploaded: false,
          certDriveUrl: '',
          giaUisp: false,
          uispDettaglio: '',
          genNome: 'Rossi Elena',
          genParentela: 'Madre',
          genCf: 'RSSLNE85M41A390K',
          genCell: '39000111001',
          genEmail: 'demo.famiglia1@example.org',
          modalitaPagamento: 'Bonifico',
          fotoConsent: false,
          consensiAudit: 'v2026-demo',
          firmaCartacea: false,
          domandaPdfUrl: ''
        },
        notas: ''
      },
      {
        idAlumno: 'AR-003',
        alumno: 'Bianchi Sofia',
        sede: "Paso Pa'Lante",
        grupo: '17:00 Ragazzi',
        gradoActual: '4° Kup (Blu)',
        gradoAspira: '3° Kup (Blu/Rossa)',
        planilla: 'SÍ',
        pagado: 'SÍ',
        passaporto: 'SÍ',
        passaportoStu: 'Pagato (in arrivo)',
        total: 80,
        clases: 22,
        certOk: true,
        seguroUisp: 'In regola',
        asd: { status: 'ok', motivo: '' },
        aprobado: 'Pendiente',
        firmaCartacea: 'SÍ',
        hasDomanda: true,
        domanda: {
          domandaId: 'DOM-2026-003',
          timestamp: '2026-12-03 17:45',
          cognome: 'Bianchi',
          nome: 'Sofia',
          sesso: 'F',
          codiceFiscale: 'BNCSFO08L50A390W',
          luogoNascita: 'Arezzo',
          provNascita: 'AR',
          dataNascita: '10/07/2008',
          resVia: 'Corso Italia 45',
          resComune: 'Arezzo',
          resCap: '52100',
          resProv: 'AR',
          cellulare: '39000111003',
          email: 'sofia.demo@example.org',
          contattoEmergenza: 'Padre Marco · 39000111004',
          certTipo: 'Agonistico',
          certScadenza: '15/09/2027',
          certUploaded: true,
          certDriveUrl: 'https://example.org/cert-demo',
          giaUisp: true,
          uispDettaglio: 'Altra ASD 2026/27',
          genNome: '',
          genParentela: '',
          genCf: '',
          genCell: '',
          genEmail: '',
          modalitaPagamento: 'Conto ASD',
          fotoConsent: true,
          consensiAudit: 'v2026-demo',
          firmaCartacea: true,
          domandaPdfUrl: 'https://example.org/domanda-demo.pdf'
        },
        notas: ''
      },
      {
        idAlumno: 'AR-006',
        alumno: 'Ferrari Tommaso',
        sede: 'Gold Star Gym',
        grupo: '15:30 Bambini',
        gradoActual: '7° Kup (Gialla/Verde)',
        gradoAspira: '6° Kup (Verde)',
        planilla: 'NO',
        pagado: 'NO',
        passaporto: 'SÍ',
        passaportoStu: 'Da richiedere',
        total: 80,
        clases: 9,
        certOk: false,
        seguroUisp: 'Pendiente',
        asd: { status: 'unknown', motivo: 'Sin registro en ASD' },
        aprobado: 'Pendiente',
        firmaCartacea: 'NO',
        hasDomanda: false,
        domanda: null,
        notas: 'Falta enviar esame_form'
      },
      {
        idAlumno: 'AR-008',
        alumno: 'Galli Alessandro',
        sede: "Paso Pa'Lante",
        grupo: '15:30 Bambini',
        gradoActual: '9° Kup (Bianca/Gialla)',
        gradoAspira: '8° Kup (Gialla)',
        planilla: 'SÍ',
        pagado: 'SÍ',
        passaporto: 'NO',
        passaportoStu: 'In attesa verifica',
        total: 50,
        clases: 16,
        certOk: true,
        seguroUisp: 'In regola',
        asd: { status: 'ok', motivo: '' },
        aprobado: 'Pendiente',
        firmaCartacea: 'SÍ',
        hasDomanda: true,
        domanda: {
          domandaId: 'DOM-2026-008',
          timestamp: '2026-12-04 16:30',
          cognome: 'Galli',
          nome: 'Alessandro',
          sesso: 'M',
          codiceFiscale: 'GLLLSN21P11A390D',
          luogoNascita: 'Arezzo',
          provNascita: 'AR',
          dataNascita: '11/09/2021',
          resVia: 'Via Veneto 72',
          resComune: 'Arezzo',
          resCap: '52100',
          resProv: 'AR',
          cellulare: '39000111011',
          email: 'andrea.demo@example.org',
          contattoEmergenza: 'Padre Andrea · 39000111011',
          certTipo: 'Esente 0-6 anni',
          certScadenza: '',
          certUploaded: false,
          certDriveUrl: '',
          giaUisp: false,
          uispDettaglio: '',
          genNome: 'Galli Andrea',
          genParentela: 'Padre',
          genCf: 'GLLNDR84C15A390P',
          genCell: '39000111011',
          genEmail: 'andrea.demo@example.org',
          modalitaPagamento: 'Contanti',
          fotoConsent: true,
          consensiAudit: 'v2026-demo',
          firmaCartacea: true,
          domandaPdfUrl: ''
        },
        notas: ''
      }
    ]
  };

  const stock = [
    { row: 2, articulo: 'Dobok ITFU Taglia 130', categoria: 'Dobok', disponible: 2, inArrivo: 1, asignadoNota: '1 reservado AR-008', precio: 60 },
    { row: 3, articulo: 'Dobok ITFU Taglia 140', categoria: 'Dobok', disponible: 0, inArrivo: 2, asignadoNota: '1 para AR-005', precio: 60 },
    { row: 4, articulo: 'Dobok ITFU Taglia 170', categoria: 'Dobok', disponible: 1, inArrivo: 0, asignadoNota: '', precio: 65 },
    { row: 5, articulo: 'Guantoni Semi-Contact M', categoria: 'Accessori', disponible: 3, inArrivo: 0, asignadoNota: '', precio: 35 },
    { row: 6, articulo: 'Calzari / Piede L', categoria: 'Accessori', disponible: 2, inArrivo: 1, asignadoNota: '', precio: 35 },
    { row: 7, articulo: 'Cintura Gialla 240cm', categoria: 'Cinture', disponible: 4, inArrivo: 0, asignadoNota: '', precio: 10 },
    { row: 8, articulo: 'Cintura Verde 260cm', categoria: 'Cinture', disponible: 3, inArrivo: 0, asignadoNota: '', precio: 10 },
    { row: 9, articulo: 'Maglietta CHS Nera M', categoria: 'Abbigliamento', disponible: 5, inArrivo: 0, asignadoNota: '', precio: 20 }
  ];

  const pedidosMaterial = [
    {
      pedidoId: 'MAT-2026-011',
      timestamp: '2026-12-05T18:20:00',
      stato: 'Solicitado',
      allievo: 'Rossi Lorenzo',
      sede: "Paso Pa'Lante",
      telefono: '39000111001',
      email: 'elena.demo@example.com',
      resumenArticulos: 'Pack Protezioni Completas',
      detalleTalles: 'Guantoni S · Calzari S · Paradenti',
      quotaIndicativa: 85,
      noteAllievo: 'Per esame dicembre',
      noteInterne: ''
    },
    {
      pedidoId: 'MAT-2026-012',
      timestamp: '2026-12-06T10:15:00',
      stato: 'Listo para entregar',
      allievo: 'Bianchi Sofia',
      sede: "Paso Pa'Lante",
      telefono: '39000111003',
      email: 'sofia.demo@example.com',
      resumenArticulos: 'Maglietta CHS Nera (S)',
      detalleTalles: 'Taglia S · Nero',
      quotaIndicativa: 20,
      noteAllievo: '',
      noteInterne: 'Separada en bolso'
    }
  ];

  const mendoza = [
    {
      row: 2,
      instructor: 'Instructor Norte (Demo)',
      sedes: 2,
      allievi: 48,
      examenes: '2 al año (Jul / Dic)',
      focus: 'Consolidar grupos infantiles y pre-examen I Dan'
    },
    {
      row: 3,
      instructor: 'Instructor Sur (Demo)',
      sedes: 1,
      allievi: 26,
      examenes: '2 al año (Jul / Dic)',
      focus: 'Captación colegios zona sur y formas básicas'
    },
    {
      row: 4,
      instructor: 'Instructor Este (Demo)',
      sedes: 1,
      allievi: 19,
      examenes: '1 al año (Dic)',
      focus: 'Preparación física y combate semi-contacto'
    }
  ];

  const mendozaLiq = {
    saldoResumenARS: 185000,
    saldoPendienteARS: 185000,
    totalDevengadoARS: 420000,
    eventos: [
      {
        id: 'MZA-2026-03',
        fecha: '02/12/2026',
        tipo: 'Examen Kup',
        evento: 'Mesa Diciembre Zona Norte (Demo)',
        instructor: 'Instructor Norte (Demo)',
        gradoDan: 0,
        cantidad: 22,
        libres: 2,
        detalle: '20 arancelados + 2 becados',
        comision: 185000,
        estado: 'Pendiente'
      },
      {
        id: 'MZA-2026-02',
        fecha: '18/10/2026',
        tipo: 'Seminario',
        evento: 'Stage Técnico Tul (Demo)',
        instructor: 'Instructor Sur (Demo)',
        gradoDan: 2,
        cantidad: 18,
        libres: 0,
        detalle: 'Seminario sabatino completo',
        comision: 125000,
        estado: 'Pagado'
      },
      {
        id: 'MZA-2026-01',
        fecha: '12/07/2026',
        tipo: 'Examen Kup',
        evento: 'Mesa Invierno Mendoza (Demo)',
        instructor: 'Instructor Norte (Demo)',
        gradoDan: 0,
        cantidad: 15,
        libres: 1,
        detalle: 'Liquidación cerrada',
        comision: 110000,
        estado: 'Pagado'
      }
    ],
    informativos: [
      {
        id: 'INF-2026-02',
        fecha: '20/11/2026',
        tipo: 'Indumentaria',
        evento: 'Pedido Dobok x6 (Demo)',
        instructor: 'Instructor Norte (Demo)',
        gradoDan: 0,
        cantidad: 6,
        libres: 0,
        detalle: 'Informativo sin comisión directa',
        comision: 0,
        estado: 'Entregado'
      },
      {
        id: 'INF-2026-01',
        fecha: '05/09/2026',
        tipo: 'Libreta',
        evento: 'Libretas ITFU x12 (Demo)',
        instructor: 'Instructor Sur (Demo)',
        gradoDan: 0,
        cantidad: 12,
        libres: 0,
        detalle: 'Material institucional',
        comision: 0,
        estado: 'Archivado'
      }
    ]
  };

  const volanteo = [
    {
      id: 'VOL-DEMO-01',
      fecha: today,
      inicio: `${today}T16:15:00`,
      fin: `${today}T17:02:00`,
      duracionMin: 47,
      distanciaKm: 2.35,
      volantes: 160,
      afiches: 6,
      tipoObjetivo: 'escuela',
      objetivo: "Paso Pa'Lante",
      zona: 'Centro / Corso Italia',
      notas: 'Salida escuelas primarias + comercios deportivos.',
      puntos: [
        [43.4624, 11.8808],
        [43.4631, 11.8819],
        [43.4642, 11.8825],
        [43.4651, 11.8812],
        [43.4658, 11.8794],
        [43.4646, 11.8782],
        [43.4635, 11.8795]
      ],
      pines: [
        { lat: 43.4642, lng: 11.8825, nota: 'Comercio esquina Corso Italia', volantes: 60, afiches: 2 },
        { lat: 43.4658, lng: 11.8794, nota: 'Plaza estación', volantes: 100, afiches: 4 }
      ],
      syncStatus: 'synced'
    },
    {
      id: 'VOL-DEMO-02',
      fecha: '2026-12-03',
      inicio: '2026-12-03T10:20:00',
      fin: '2026-12-03T10:55:00',
      duracionMin: 35,
      distanciaKm: 1.65,
      volantes: 95,
      afiches: 4,
      tipoObjetivo: 'evento',
      objetivo: 'Open Day Diciembre',
      zona: 'Zona Giotto / Panta Sport',
      notas: 'Campaña abierta niños y adultos.',
      puntos: [
        [43.4578, 11.8789],
        [43.4586, 11.8774],
        [43.4598, 11.8768],
        [43.4609, 11.8779],
        [43.4596, 11.8796],
        [43.4582, 11.8798]
      ],
      pines: [
        { lat: 43.4598, lng: 11.8768, nota: 'Parque Giotto', volantes: 55, afiches: 2 }
      ],
      syncStatus: 'synced'
    },
    {
      id: 'VOL-DEMO-03',
      fecha: '2026-11-28',
      inicio: '2026-11-28T15:40:00',
      fin: '2026-11-28T16:25:00',
      duracionMin: 45,
      distanciaKm: 1.9,
      volantes: 120,
      afiches: 5,
      tipoObjetivo: 'escuela',
      objetivo: 'Gold Star Gym',
      zona: 'Saione / Viale Mecenate',
      notas: 'Comercios y paradas de bus cerca del gym.',
      puntos: [
        [43.4675, 11.8705],
        [43.4682, 11.8719],
        [43.4691, 11.8732],
        [43.4684, 11.8746],
        [43.4671, 11.8731]
      ],
      pines: [
        { lat: 43.4682, lng: 11.8719, nota: 'Via Fiorentina', volantes: 70, afiches: 3 }
      ],
      syncStatus: 'synced'
    }
  ];

  const demoTasks = [
    { id: 'T1', text: 'Confirmar certificados médicos pendientes', bucket: 'urgente', done: false },
    { id: 'T2', text: 'Revisar talles de doboks en Stock', bucket: 'importante', done: false },
    { id: 'T3', text: 'Planificar clase de examen 1° Grupo', bucket: 'urgente', done: false }
  ];

  return {
    students,
    cuotasAlumnos,
    planesActivos,
    cuentas,
    compromisos,
    movimientos,
    pendingTrials,
    presenze,
    examen,
    stock,
    pedidosMaterial,
    mendoza,
    mendozaLiq,
    volanteo,
    demoTasks,
    internacional: {
      updatedAt: nowFormattedIt(),
      saldoPablo: {
        devengado: 680000,
        pagado: 250000,
        pendiente: 430000,
        notas: 'Liquidación de prueba demo · Transferencias desde Mendoza'
      },
      saldoTomas: {
        devengado: 310000,
        pagado: 150000,
        pendiente: 160000,
        notas: 'Saldo demo Sabonim Tomás Martini'
      },
      eurEmanuel: { total: 420, pagado: 200, saldo: 220 },
      eurProveedor: { total: 310, pagado: 310, saldo: 0 },
      eurCruces: { total: 140, pagado: 60, saldo: 80 },
      movimientosArg: [
        {
          row: 6,
          fecha: '02/12/2026',
          beneficiario: 'Sabonim Pablo (Italia)',
          concepto: 'Examen Gups Noviembre (Red Mendoza)',
          aFavor: 680000,
          pagado: 0,
          saldo: 680000,
          estado: 'Pendiente',
          notas: 'Comisión escalón demo'
        },
        {
          row: 7,
          fecha: '08/12/2026',
          beneficiario: 'Sabonim Pablo (Italia)',
          concepto: 'Transferencia parcial Sabomnim Emanuel Fernández',
          aFavor: 0,
          pagado: 250000,
          saldo: -250000,
          estado: 'Cobrado',
          notas: 'Acreditado en cuenta AR'
        },
        {
          row: 8,
          fecha: '09/12/2026',
          beneficiario: 'Sabonim Tomás Martini (España)',
          concepto: 'Aranceles línea Barcelona',
          aFavor: 310000,
          pagado: 150000,
          saldo: 160000,
          estado: 'Parcial',
          notas: 'Movimiento demo'
        }
      ],
      pedidosEuropa: [
        {
          row: 7,
          fecha: '05/12/2026',
          responsable: 'Sabonim Pablo Gil',
          proveedor: 'Sabomnim Emanuel (Arg)',
          categoria: 'Dobok',
          detalle: '6 Doboks ITFU + 4 cinturones',
          estado: 'Pedido',
          total: 420,
          pagado: 200,
          saldo: 220,
          notas: 'Envío consolidado demo'
        },
        {
          row: 8,
          fecha: '07/12/2026',
          responsable: 'Sabonim Pablo Gil',
          proveedor: 'Proveedor Europeo',
          categoria: 'Protecciones',
          detalle: 'Pack protectores pies/manos',
          estado: 'Pagado',
          total: 310,
          pagado: 310,
          saldo: 0,
          notas: 'Entrega Arezzo'
        },
        {
          row: 9,
          fecha: '10/12/2026',
          responsable: 'Sabonim Tomás Martini',
          proveedor: 'Cruce Pablo ↔ Tomás',
          categoria: 'Libretas',
          detalle: '10 Libretas ITFU Barcelona',
          estado: 'Pedido',
          total: 140,
          pagado: 60,
          saldo: 80,
          notas: 'Ajuste entre sedes'
        }
      ],
      stockLibre: [
        {
          row: 3,
          pais: 'Italia - Arezzo',
          categoria: 'Dobok',
          item: 'Dobok ITFU Gups',
          talle: '150 cm',
          cantidad: 3,
          origen: 'Proveedor Europeo',
          notas: 'Sin asignar'
        },
        {
          row: 4,
          pais: 'España - Barcelona',
          categoria: 'Libretas',
          item: 'Libreta Oficial ITFU',
          talle: 'Único',
          cantidad: 7,
          origen: 'Sabomnim Emanuel (Arg)',
          notas: 'Disponible BCN'
        }
      ],
      paises: [
        {
          responsable: 'Sabonim Pablo Gil',
          pais: 'Italia (Arezzo)',
          sedes: 3,
          activos: 46,
          kids: 26,
          adultos: 20,
          instructores: 1
        },
        {
          responsable: 'Sabonim Tomás Martini',
          pais: 'España (Barcelona)',
          sedes: 2,
          activos: 32,
          kids: 18,
          adultos: 14,
          instructores: 1
        },
        {
          responsable: 'Sabomnim Emanuel Fernández',
          pais: 'Argentina (Mendoza · Red Total)',
          sedes: 56,
          activos: 836,
          kids: 490,
          adultos: 346,
          instructores: 28
        }
      ]
    },
    sessions: [],
    processedReqs: {}
  };
}

function getDb() {
  let db = getDemoDbRaw();
  if (!db) {
    db = createInitialDb();
    setDemoDbRaw(db);
  } else if (!db.examen || !db.stock || !db.pedidosMaterial || !db.mendoza || !db.mendozaLiq || !db.volanteo || !db.demoTasks || !db.internacional) {
    const fresh = createInitialDb();
    db.examen = db.examen || fresh.examen;
    db.stock = db.stock || fresh.stock;
    db.pedidosMaterial = db.pedidosMaterial || fresh.pedidosMaterial;
    db.mendoza = db.mendoza || fresh.mendoza;
    db.mendozaLiq = db.mendozaLiq || fresh.mendozaLiq;
    db.volanteo = db.volanteo || fresh.volanteo;
    db.demoTasks = db.demoTasks || fresh.demoTasks;
    db.internacional = db.internacional || fresh.internacional;
    setDemoDbRaw(db);
  }
  return db;
}

function saveDb(db) {
  setDemoDbRaw(db);
}

export function resetDemoDb() {
  clearDemoDb();
  return getDb();
}

function studentBelongsToGroup(student, groupId) {
  const tokens = String(student.turno || '')
    .split('+')
    .map((s) => s.trim());
  return tokens.includes(groupId);
}

function computeStreaks(db) {
  const byStudent = {};
  const ordered = [...db.presenze].sort((a, b) => a.dateStr.localeCompare(b.dateStr));
  for (const row of ordered) {
    if (!row.id || row.id === 'PRUEBA') continue;
    if (row.status === 'NO') {
      byStudent[row.id] = (byStudent[row.id] || 0) + 1;
    } else if (row.status === 'SÍ') {
      byStudent[row.id] = 0;
    }
  }
  return byStudent;
}

function computeMonthlyStats(db) {
  const stats = {};
  for (const row of db.presenze) {
    if (!row.id || row.id === 'PRUEBA') continue;
    if (!stats[row.id]) stats[row.id] = { present: 0, total: 0, pct: 100 };
    stats[row.id].total += 1;
    if (row.status === 'SÍ') stats[row.id].present += 1;
  }
  for (const id of Object.keys(stats)) {
    const s = stats[id];
    s.pct = s.total > 0 ? Math.round((s.present / s.total) * 100) : 100;
  }
  return stats;
}

function buildCuotasAlertas(db) {
  const vencidos = [];
  const esteMes = [];
  const proximoMes = [];

  const grupos = {};
  for (const c of db.cuotasAlumnos) {
    if (c.proximoCobro === 'Mensual' || c.estado === 'Inactivo') continue;
    let diff = null;
    if (c.proximoCobro === 'Nov 2026' || c.estado === 'Pendiente') diff = -1;
    else if (c.proximoCobro === 'Dic 2026') diff = 0;
    else if (c.proximoCobro === 'Ene 2027') diff = 1;
    if (diff === null) continue;

    const nombreGrupo = c.familia && c.familia !== '—' ? `Familia ${c.familia}` : c.alumno;
    const key = `${nombreGrupo}|${c.proximoCobro}`;
    if (!grupos[key]) {
      grupos[key] = {
        nombre: nombreGrupo,
        dojang: c.dojang,
        modalidad: c.modalidad,
        cobro: c.proximoCobro,
        diff,
        alumnos: []
      };
    }
    grupos[key].alumnos.push(String(c.alumno || '').split(' ')[0]);
  }

  for (const g of Object.values(grupos)) {
    if (g.diff < 0) vencidos.push(g);
    else if (g.diff === 0) esteMes.push(g);
    else if (g.diff === 1) proximoMes.push(g);
  }

  return { vencidos, esteMes, proximoMes };
}

function totalDisponible(cuentas) {
  return Number(cuentas['Cuenta ASD'] || 0) + Number(cuentas.Efectivo || 0) + Number(cuentas['Banco Personal'] || 0);
}

function computeExamenTotales(ex) {
  const cands = ex?.candidatos || [];
  const gastos = ex?.gastos || [];
  const pagadosList = cands.filter((c) => c.pagado === 'SÍ');
  const recaudado = pagadosList.reduce((acc, c) => acc + Number(c.total || 0), 0);
  const totalGastos = gastos.reduce((acc, g) => acc + Number(g.costo || 0), 0);
  return {
    totalCandidatos: cands.length,
    pagados: pagadosList.length,
    pendientesPago: cands.length - pagadosList.length,
    recaudado,
    totalGastos,
    neto: recaudado - totalGastos
  };
}

function detectCuentaFromMetodo(metodo) {
  if (metodo === 'Contanti') return 'Efectivo';
  if (metodo === 'Conto ASD' || metodo === 'Bonifico') return 'Cuenta ASD';
  if (metodo === 'Banco Personal') return 'Banco Personal';
  return null; // "Recepción Gym" no suma a CAJA
}

function okResponse(action, reqId, data) {
  return {
    ok: true,
    action,
    reqId,
    serverTime: new Date().toISOString(),
    data
  };
}

function errResponse(action, reqId, errorCode, error) {
  return {
    ok: false,
    action,
    reqId,
    errorCode,
    error
  };
}

function scopeDemoInternacional(intl) {
  const sessProfile = getSession()?.profile;
  const canSeePablo = sessProfile?.features?.internacionalFullArg !== false;
  const defaultActor =
    sessProfile?.role === 'master'
      ? 'emanuel'
      : !canSeePablo || sessProfile?.userId === 'tomas_martini'
        ? 'tomas'
        : 'pablo';
  const cloned = JSON.parse(JSON.stringify(intl || {}));
  if (!canSeePablo) {
    cloned.saldoPablo = null;
    cloned.movimientosArg = (cloned.movimientosArg || []).filter((m) =>
      /tom[aá]s|espa[nñ]a|barcelona/i.test(String(m?.beneficiario || ''))
    );
  }
  cloned.access = {
    scope: canSeePablo ? 'full' : 'tomas_scoped',
    canSeePabloArg: canSeePablo,
    canWrite: true,
    defaultActor
  };
  return cloned;
}

export function handleMockApi(action, payload = {}, reqId = '', token = '') {
  const db = getDb();

  if (action === 'PWA_LOGIN') {
    const pin = String(payload?.pin || '').trim();
    if (pin !== '1234') {
      return errResponse(action, reqId, 'INVALID_PIN', 'PIN incorrecto (en Modo Demo es 1234).');
    }
    const newToken = 'demo-tok-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    db.sessions.push({ token: newToken, expiresAt });
    saveDb(db);
    return okResponse(action, reqId, { token: newToken, expiresAt });
  }

  const validSession = db.sessions.find((s) => s.token === token && new Date(s.expiresAt).getTime() > Date.now());
  if (!validSession) {
    return errResponse(action, reqId, 'AUTH_EXPIRED', 'Sesión expirada o inválida.');
  }

  if (action === 'PWA_LOGOUT') {
    db.sessions = db.sessions.filter((s) => s.token !== token);
    saveDb(db);
    return okResponse(action, reqId, { revoked: true });
  }

  const writeActions = new Set([
    'PWA_SAVE_ATTENDANCE',
    'PWA_TOGGLE_ATTENDANCE_CELL',
    'PWA_CAJA_MOVEMENT',
    'PWA_CAJA_SET_EXACT',
    'PWA_REGISTER_ABBONAMENTO',
    'PWA_UPSERT_STUDENT',
    'PWA_IMPORT_STUDENTS',
    'PWA_MERGE_STUDENTS',
    'PWA_PROVA_UPDATE_STATUS',
    'PWA_EXAM_UPDATE_CANDIDATE',
    'PWA_EXAM_SAVE_EXPENSE',
    'PWA_STOCK_UPDATE',
    'PWA_MATERIAL_UPDATE_STATUS',
    'PWA_CAJA_EDIT_MOVEMENT',
    'PWA_CAJA_DELETE_MOVEMENT',
    'PWA_EXAM_ADD_CANDIDATE',
    'PWA_EXAM_UPDATE_CONFIG',
    'PWA_EXAM_CLOSE_AND_PROMOTE',
    'PWA_AI_EXECUTE',
    'PWA_CREATE_FEEDBACK',
    'PWA_ADMIN_UPDATE_FEEDBACK',
    'PWA_CREATE_SUPERIOR_NOTICE',
    'PWA_UPDATE_SUPERIOR_NOTICE_STATUS',
    'PWA_VOLANTEO_SAVE',
    'PWA_INT_ADD_ARG_MOVEMENT',
    'PWA_INT_ADD_PEDIDO_EU',
    'PWA_INT_UPDATE_STOCK_EU',
    'PWA_SAVE_PAYMENT_PLANS'
  ]);

  if (writeActions.has(action) && reqId && db.processedReqs[reqId]) {
    return db.processedReqs[reqId];
  }

  let res;

  if (action === 'PWA_GET_ATTENDANCE') {
    const serverDate = payload.dateStr || todayIsoRome();
    const suggestedGroupId = suggestGroupId(serverDate);
    const targetGroupId = payload.groupId || suggestedGroupId;
    const streaks = computeStreaks(db);
    const monthlyStats = computeMonthlyStats(db);

    const rosterByGroup = {};
    for (const g of ATTENDANCE_GROUPS) {
      rosterByGroup[g.id] = db.students
        .filter((s) => s.stato === 'Attivo' && studentBelongsToGroup(s, g.id))
        .map((s) => ({
          id: s.id,
          name: s.cognomeNome,
          nomeBreve: s.nomeBreve,
          belt: s.grado,
          turnoAmbiguo: String(s.turno || '').includes('+')
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    }

    const cuotaAlertsByStudent = {};
    for (const c of db.cuotasAlumnos) {
      if (c.estado === 'Pendiente' || c.proximoCobro === 'Nov 2026') {
        cuotaAlertsByStudent[c.id] = { status: c.estado, proximoCobro: c.proximoCobro, level: 'vencida' };
      } else if (c.proximoCobro === 'Dic 2026') {
        cuotaAlertsByStudent[c.id] = { status: c.estado, proximoCobro: c.proximoCobro, level: 'mes' };
      }
    }

    const sessionRecords = db.presenze
      .filter((r) => r.dateStr === serverDate && r.groupId === targetGroupId)
      .map((r) => ({ id: r.id, name: r.name, status: r.status, note: r.note }));

    res = okResponse(action, reqId, {
      serverDate,
      dateStr: serverDate,
      groupId: targetGroupId,
      suggestedGroupId,
      groups: ATTENDANCE_GROUPS,
      rosterByGroup,
      sessionRecords,
      streaks,
      monthlyStats,
      cuotaAlertsByStudent,
      pendingTrials: db.pendingTrials
        .filter((t) => t.stato === 'Prenotata')
        .map((t) => ({
          provaId: t.provaId,
          nome: t.nomeAllievo,
          sede: t.sedeScelta,
          turno: t.turnoOrario,
          groupId: t.sedeScelta === 'Gold Star Gym' ? 'GSG_KIDS' : 'PPL_KIDS',
          telefono: t.telefono,
          fasciaEta: t.fasciaEta
        }))
    });
  } else if (action === 'PWA_SAVE_ATTENDANCE') {
    const { dateStr, groupId, records = [], classNote = '' } = payload;
    if (!dateStr || !groupId) {
      return errResponse(action, reqId, 'VALIDATION_ERROR', 'Falta fecha o turno.');
    }

    db.presenze = db.presenze.filter((r) => !(r.dateStr === dateStr && r.groupId === groupId));
    for (const rec of records) {
      db.presenze.push({
        dateStr,
        groupId,
        id: rec.id || 'PRUEBA',
        name: rec.name,
        status: rec.status,
        note: rec.note || classNote || 'PWA Instructor'
      });

      if (rec.status === 'PRUEBA') {
        const trial = db.pendingTrials.find(
          (t) => t.stato === 'Prenotata' && t.nomeAllievo.toLowerCase() === String(rec.name || '').toLowerCase()
        );
        if (trial) trial.stato = 'Provato';
      }
    }

    res = okResponse(action, reqId, {
      savedCount: records.length,
      dateStr,
      groupId,
      updatedStreaks: computeStreaks(db)
    });
  } else if (action === 'PWA_GET_ATTENDANCE_MONTH') {
    const serverDate = todayIsoRome();
    const monthStr = /^\d{4}-\d{2}$/.test(String(payload?.monthStr || '')) ? payload.monthStr : serverDate.slice(0, 7);
    const groupId = payload?.groupId || suggestGroupId(serverDate);

    const monthRecs = db.presenze.filter((r) => r.groupId === groupId && String(r.dateStr || '').startsWith(monthStr));
    const dateSet = new Set();
    const trialsByDate = {};
    const byStudent = new Map();
    const seenNames = new Map();

    for (const r of monthRecs) {
      dateSet.add(r.dateStr);
      if (r.status === 'PRUEBA' || r.id === 'PRUEBA') {
        if (!trialsByDate[r.dateStr]) trialsByDate[r.dateStr] = [];
        if (r.name) trialsByDate[r.dateStr].push(r.name);
        continue;
      }
      if (r.status !== 'SÍ' && r.status !== 'NO') continue;
      if (!byStudent.has(r.id)) byStudent.set(r.id, {});
      byStudent.get(r.id)[r.dateStr] = r.status;
      if (r.name) seenNames.set(r.id, r.name);
    }

    const dates = [...dateSet].sort();
    const stuMap = new Map();
    for (const s of db.students) {
      if ((s.stato === 'Attivo' && studentBelongsToGroup(s, groupId)) || byStudent.has(s.id)) {
        stuMap.set(s.id, { id: s.id, name: s.cognomeNome, nomeBreve: s.nomeBreve, belt: s.grado });
      }
    }
    for (const [sid, sname] of seenNames.entries()) {
      if (!stuMap.has(sid)) {
        stuMap.set(sid, { id: sid, name: sname, nomeBreve: sname.split(/\s+/)[0] || sname, belt: '' });
      }
    }

    const rows = [...stuMap.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((st) => {
        const cells = byStudent.get(st.id) || {};
        let present = 0;
        let absent = 0;
        const ordered = [];
        for (const d of dates) {
          if (cells[d] === 'SÍ') {
            present++;
            ordered.push('SÍ');
          } else if (cells[d] === 'NO') {
            absent++;
            ordered.push('NO');
          }
        }
        let streak = 0;
        for (let i = ordered.length - 1; i >= 0; i--) {
          if (ordered[i] === 'NO') streak++;
          else break;
        }
        const total = present + absent;
        return {
          ...st,
          cells,
          present,
          absent,
          total,
          pct: total > 0 ? Math.round((present / total) * 100) : 100,
          streak
        };
      });

    res = okResponse(action, reqId, {
      monthStr,
      groupId,
      groups: ATTENDANCE_GROUPS,
      dates,
      rows,
      trialsByDate
    });
  } else if (action === 'PWA_TOGGLE_ATTENDANCE_CELL') {
    const { dateStr = '', groupId = '', studentId = '', studentName = 'Alumno', status = '' } = payload || {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !groupId || !studentId) {
      return errResponse(action, reqId, 'VALIDATION_ERROR', 'Fecha, turno o alumno inválido.');
    }
    db.presenze = db.presenze.filter((r) => !(r.dateStr === dateStr && r.groupId === groupId && r.id === studentId));
    if (status === 'SÍ' || status === 'NO') {
      db.presenze.push({ dateStr, groupId, id: studentId, name: studentName, status, note: 'Planilla Mensual' });
    }
    const monthPrefix = dateStr.slice(0, 7);
    const stRecs = db.presenze
      .filter((r) => r.groupId === groupId && r.id === studentId && String(r.dateStr).startsWith(monthPrefix))
      .sort((a, b) => a.dateStr.localeCompare(b.dateStr));
    let present = 0;
    let absent = 0;
    let streak = 0;
    for (const r of stRecs) {
      if (r.status === 'SÍ') present++;
      else if (r.status === 'NO') absent++;
    }
    for (let i = stRecs.length - 1; i >= 0; i--) {
      if (stRecs[i].status === 'NO') streak++;
      else if (stRecs[i].status === 'SÍ') break;
    }
    const total = present + absent;
    res = okResponse(action, reqId, {
      dateStr,
      groupId,
      studentId,
      status,
      rowStats: { present, absent, total, pct: total > 0 ? Math.round((present / total) * 100) : 100, streak }
    });
  } else if (action === 'PWA_GET_CAJA') {
    const limit = Number(payload.limitMovements || 40);
    res = okResponse(action, reqId, {
      cuentas: { ...db.cuentas },
      totalDisponible: totalDisponible(db.cuentas),
      compromisos: db.compromisos,
      movimientos: db.movimientos.slice(0, limit),
      planesActivos: db.planesActivos,
      cuotasAlertas: buildCuotasAlertas(db),
      cuotasAlumnos: db.cuotasAlumnos
    });
  } else if (action === 'PWA_CAJA_MOVEMENT') {
    const { tipo, cuenta, monto, concepto, metodo, alumnoId = 'CAJA', sede = 'Arezzo', mesCompetencia = 'Diciembre 2026' } = payload;
    const numericMonto = Math.abs(Number(monto || 0));
    if (!numericMonto || !concepto || !cuenta) {
      return errResponse(action, reqId, 'VALIDATION_ERROR', 'Completá monto, cuenta y concepto.');
    }
    const signedImporte = tipo === 'GASTO' ? -numericMonto : numericMonto;
    db.cuentas[cuenta] = Number(db.cuentas[cuenta] || 0) + signedImporte;
    db.cuentas.updatedAt = nowFormattedIt();

    const student = db.students.find((s) => s.id === alumnoId);
    const movement = {
      row: db.movimientos.length + 12,
      fecha: nowFormattedIt(),
      alumnoId: alumnoId || 'CAJA',
      alumno: student ? student.cognomeNome : '—',
      sede,
      tipo: `${tipo}: ${concepto}`,
      importe: signedImporte,
      metodo: metodo || cuenta,
      detalle: concepto,
      mesCompetencia
    };
    db.movimientos.unshift(movement);

    res = okResponse(action, reqId, {
      cuentas: { ...db.cuentas },
      totalDisponible: totalDisponible(db.cuentas),
      movement
    });
  } else if (action === 'PWA_CAJA_SET_EXACT') {
    const { cuenta, saldoReal, nota = '' } = payload;
    const realNum = Number(saldoReal);
    if (!cuenta || Number.isNaN(realNum)) {
      return errResponse(action, reqId, 'VALIDATION_ERROR', 'Cuenta o saldo inválido.');
    }
    const prev = Number(db.cuentas[cuenta] || 0);
    const diff = realNum - prev;
    db.cuentas[cuenta] = realNum;
    db.cuentas.updatedAt = nowFormattedIt();

    const movement = {
      row: db.movimientos.length + 12,
      fecha: nowFormattedIt(),
      alumnoId: 'CAJA',
      alumno: '—',
      sede: 'Arezzo',
      tipo: `AJUSTE ARQUEO: ${cuenta}`,
      importe: diff,
      metodo: cuenta,
      detalle: nota || `Arqueo de ${prev}€ a ${realNum}€`,
      mesCompetencia: 'Diciembre 2026'
    };
    db.movimientos.unshift(movement);

    res = okResponse(action, reqId, {
      cuentas: { ...db.cuentas },
      totalDisponible: totalDisponible(db.cuentas),
      movement
    });
  } else if (action === 'PWA_REGISTER_ABBONAMENTO') {
    const { alumnoId, planCode, tier = 'ind', metodo, montoCustom, dobokSize = '', notas = '' } = payload;
    const student = db.students.find((s) => s.id === alumnoId);
    const plan = db.planesActivos.find((p) => p.codigo === planCode);
    if (!student || !plan) {
      return errResponse(action, reqId, 'NOT_FOUND', 'Alumno o plan no encontrado.');
    }

    const tierPrice =
      tier === 'fam3' ? plan.precioFam3 : tier === 'fam2' ? plan.precioFam2 : plan.precioInd;
    const total = montoCustom !== undefined && montoCustom !== '' ? Number(montoCustom) : tierPrice;

    const dobokRegistered =
      (plan.incluyeDobok === true || String(plan.incluyeDobok || '').toLowerCase().startsWith('s')) &&
      Number(plan.parteDobok) > 0;
    if (dobokRegistered) {
      const parteDobok = Math.min(Number(plan.parteDobok), total);
      const parteCuota = Math.max(0, total - parteDobok);
      const sizeTxt = dobokSize ? `Talle ${dobokSize}` : 'Talle a definir';
      db.movimientos.unshift({
        row: db.movimientos.length + 12,
        fecha: nowFormattedIt(),
        alumnoId: student.id,
        alumno: student.cognomeNome,
        sede: student.sede,
        tipo: `DOBOK: ${plan.nombreIt}`,
        importe: parteDobok,
        metodo,
        detalle: `Stock In Arrivo +1 (${sizeTxt}) · ${notas || 'Pack'}`,
        mesCompetencia: 'Diciembre 2026'
      });
      db.movimientos.unshift({
        row: db.movimientos.length + 13,
        fecha: nowFormattedIt(),
        alumnoId: student.id,
        alumno: student.cognomeNome,
        sede: student.sede,
        tipo: `ABBONAMENTO: ${plan.nombreIt} (Cuota)`,
        importe: parteCuota,
        metodo,
        detalle: notas || 'Registro PWA',
        mesCompetencia: 'Diciembre 2026'
      });
    } else {
      db.movimientos.unshift({
        row: db.movimientos.length + 12,
        fecha: nowFormattedIt(),
        alumnoId: student.id,
        alumno: student.cognomeNome,
        sede: student.sede,
        tipo: `${plan.tipo === 'Federativo' ? 'FEDERATIVO' : 'ABBONAMENTO'}: ${plan.nombreIt}`,
        importe: total,
        metodo,
        detalle: notas || 'Registro PWA',
        mesCompetencia: 'Diciembre 2026'
      });
    }

    const targetCuenta = detectCuentaFromMetodo(metodo);
    if (targetCuenta) {
      db.cuentas[targetCuenta] = Number(db.cuentas[targetCuenta] || 0) + total;
      db.cuentas.updatedAt = nowFormattedIt();
    }

    let cuotaRow = db.cuotasAlumnos.find((c) => c.id === student.id);
    if (plan.meses > 0 && plan.tipo !== 'Federativo') {
      const nextLabel = plan.meses >= 6 ? 'Jun 2027' : plan.meses >= 3 ? 'Mar 2027' : 'Ene 2027';
      const paidLabel = plan.meses >= 6 ? 'May 2027' : plan.meses >= 3 ? 'Feb 2027' : 'Dic 2026';
      if (!cuotaRow) {
        cuotaRow = {
          id: student.id,
          alumno: student.cognomeNome,
          dojang: student.sede,
          familia: '—',
          modalidad: plan.nombreIt,
          cuotaMensual: Math.round(total / plan.meses),
          pagadoHasta: paidLabel,
          proximoCobro: nextLabel,
          estado: 'Activo'
        };
        db.cuotasAlumnos.push(cuotaRow);
      } else {
        cuotaRow.modalidad = plan.nombreIt;
        cuotaRow.pagadoHasta = paidLabel;
        cuotaRow.proximoCobro = nextLabel;
        cuotaRow.estado = 'Activo';
      }
      student.statoQuota = 'Al día';
    }

    res = okResponse(action, reqId, {
      cuentas: { ...db.cuentas },
      totalDisponible: totalDisponible(db.cuentas),
      cuotaRow,
      dobokRegistered
    });
  } else if (action === 'PWA_GET_STUDENTS') {
    const includeInactive = Boolean(payload.includeInactive);
    const cuotaMap = Object.fromEntries(db.cuotasAlumnos.map((c) => [c.id, c]));

    const list = db.students
      .filter((s) => includeInactive || s.stato !== 'Inattivo')
      .map((s) => {
        const cuota = cuotaMap[s.id];
        return {
          id: s.id,
          cognomeNome: s.cognomeNome,
          nomeBreve: s.nomeBreve,
          sede: s.sede,
          turno: s.turno,
          turnoAmbiguo: String(s.turno || '').includes('+'),
          grado: s.grado,
          stato: s.stato,
          modalitaPagamento: s.modalitaPagamento,
          cellulare: s.cellulare,
          dni: s.dni || '',
          certificatoMedico: s.certificatoMedico,
          certOk: s.certOk,
          tesseramentoUisp: s.tesseramentoUisp,
          passaportoSportivo: s.passaportoSportivo,
          cuotaEstado: cuota?.estado || s.statoQuota,
          cuotaProximoCobro: cuota?.proximoCobro || '—',
          asdSemaforo:
            s.asdSemaforo && s.asdSemaforo.tesseraOk && s.asdSemaforo.certOk && s.asdSemaforo.ammissioneOk
              ? 'ok'
              : s.asdSemaforo
                ? 'pending'
                : 'unknown'
        };
      });

    res = okResponse(action, reqId, {
      students: list,
      pendingTrials: db.pendingTrials,
      asdSemaforoCachedAt: new Date().toISOString()
    });
  } else if (action === 'PWA_GET_STUDENT_DETAIL') {
    const s = db.students.find((item) => item.id === payload.id);
    if (!s) {
      return errResponse(action, reqId, 'NOT_FOUND', 'Alumno no encontrado.');
    }
    const cuota = db.cuotasAlumnos.find((c) => c.id === s.id) || null;
    const streaks = computeStreaks(db);
    const recentPresenze = db.presenze
      .filter((p) => p.id === s.id)
      .slice(-15)
      .reverse()
      .map((p) => ({
        data: p.dateStr,
        sede: s.sede,
        turno: p.groupId,
        presente: p.status,
        note: p.note || ''
      }));
    const recentMovimenti = db.movimientos
      .filter((m) => m.alumnoId === s.id)
      .slice(0, 10);

    const asdOk = s.asdSemaforo && s.asdSemaforo.tesseraOk && s.asdSemaforo.certOk && s.asdSemaforo.ammissioneOk;
    res = okResponse(action, reqId, {
      student: { ...s },
      cuota,
      absStreak: streaks[s.id] || 0,
      recentPresenze,
      recentMovimenti,
      asdStatus: {
        status: asdOk ? 'ok' : 'pending',
        tesseraOk: Boolean(s.asdSemaforo?.tesseraOk),
        certOk: Boolean(s.asdSemaforo?.certOk),
        ammissioneOk: Boolean(s.asdSemaforo?.ammissioneOk),
        motivo: asdOk ? '' : 'pendiente revisión',
        certDriveUrl: '',
        domandaPdfUrl: ''
      }
    });
  } else if (action === 'PWA_UPSERT_STUDENT') {
    const mode = payload?.mode || 'CREATE';
    const id = payload?.id;
    const fields = payload?.fields && typeof payload.fields === 'object' ? payload.fields : payload;
    if (!fields.cognomeNome || !fields.sede) {
      return errResponse(action, reqId, 'VALIDATION_ERROR', 'Nombre y sede son obligatorios.');
    }

    let student;
    if (mode === 'CREATE') {
      const maxNum = db.students.reduce((acc, s) => {
        const n = parseInt(String(s.id).replace('AR-', ''), 10);
        return Number.isNaN(n) ? acc : Math.max(acc, n);
      }, 0);
      const newId = `AR-${String(maxNum + 1).padStart(3, '0')}`;
      student = {
        id: newId,
        cognomeNome: fields.cognomeNome,
        nomeBreve: fields.nomeBreve || fields.cognomeNome.split(' ')[0],
        sede: fields.sede,
        turno: fields.turno || 'PPL_KIDS',
        grado: fields.grado || '10° Kup (Bianca)',
        stato: fields.stato || 'Attivo',
        modalitaPagamento: fields.modalitaPagamento || 'Mensual',
        dataDiNascita: fields.dataDiNascita || '',
        eta: fields.eta || '',
        codiceFiscale: fields.codiceFiscale || '',
        cellulare: fields.cellulare || '',
        contattoEmergenza: fields.contattoEmergenza || '',
        saluteNoteMediche: fields.saluteNoteMediche || '',
        indirizzo: fields.indirizzo || '',
        certificatoMedico: fields.certificatoMedico || 'Da consegnare',
        tesseramentoUisp: fields.tesseramentoUisp || 'In attesa',
        statoQuota: 'Nuovo iscritto',
        noteFamiglia: fields.noteFamiglia || '',
        passaportoSportivo: fields.passaportoSportivo || 'Da richiedere',
        certOk: String(fields.certificatoMedico || '').toLowerCase().includes('consegnato') ||
                String(fields.certificatoMedico || '').toLowerCase().includes('esente'),
        asdSemaforo: { tesseraOk: false, certOk: false, ammissioneOk: false }
      };
      db.students.push(student);
    } else {
      student = db.students.find((s) => s.id === id);
      if (!student) {
        return errResponse(action, reqId, 'NOT_FOUND', 'Alumno no encontrado para actualizar.');
      }
      Object.assign(student, fields);
      student.certOk =
        String(student.certificatoMedico || '').toLowerCase().includes('consegnato') ||
        String(student.certificatoMedico || '').toLowerCase().includes('esente');
    }

    res = okResponse(action, reqId, { student });
  } else if (action === 'PWA_IMPORT_STUDENTS') {
    const rawList = Array.isArray(payload?.students) ? payload.students : [];
    if (!rawList.length) {
      return errResponse(action, reqId, 'VALIDATION_ERROR', 'No hay alumnos para importar.');
    }
    const skipDuplicates = payload?.skipDuplicates !== false;
    const defaultSede = String(payload?.defaultSede || SEDES[0]).trim();
    const defaultTurno = String(payload?.defaultTurno || ATTENDANCE_GROUPS[0].id).trim();

    let maxNum = db.students.reduce((acc, s) => {
      const n = parseInt(String(s.id).replace('AR-', ''), 10);
      return Number.isNaN(n) ? acc : Math.max(acc, n);
    }, 0);

    const existingDniSet = new Set();
    const existingNameSet = new Set();
    for (const st of db.students) {
      const d = String(st.dni || '').replace(/\D/g, '');
      if (d.length >= 5) existingDniSet.add(d);
      for (const k of buildNameKeys(st.cognomeNome)) existingNameSet.add(k);
    }

    const imported = [];
    const skipped = [];
    const invalid = [];

    for (let idx = 0; idx < rawList.length; idx++) {
      const item = rawList[idx] && typeof rawList[idx] === 'object' ? rawList[idx] : {};
      const fullName =
        String(item.cognomeNome || '').trim() ||
        [item.apellido, item.nombre].filter(Boolean).join(' ').trim();
      if (!fullName) {
        invalid.push({ row: idx + 1, reason: 'Sin nombre y apellido' });
        continue;
      }
      const dniRaw = String(item.dni || '').trim();
      const dniDigits = dniRaw.replace(/\D/g, '');
      const nameKeys = buildNameKeys(fullName);

      if (
        skipDuplicates &&
        ((dniDigits.length >= 5 && existingDniSet.has(dniDigits)) || nameKeys.some((k) => existingNameSet.has(k)))
      ) {
        skipped.push({ row: idx + 1, cognomeNome: fullName, reason: 'Ya existe' });
        continue;
      }

      maxNum++;
      const newId = `AR-${String(maxNum).padStart(3, '0')}`;
      if (dniDigits.length >= 5) existingDniSet.add(dniDigits);
      for (const k of nameKeys) existingNameSet.add(k);

      const grado = normalizeBeltPreview(item.grado);
      const sede = String(item.sede || defaultSede).trim() || defaultSede;
      const turno = String(item.turno || defaultTurno).trim() || defaultTurno;
      const student = {
        id: newId,
        cognomeNome: fullName,
        nomeBreve: fullName.split(' ')[0],
        sede,
        turno,
        grado,
        stato: 'Attivo',
        modalitaPagamento: 'Mensual',
        dataDiNascita: String(item.dataDiNascita || '').trim(),
        eta: '',
        codiceFiscale: '',
        dni: dniRaw,
        cellulare: String(item.cellulare || '').trim(),
        contattoEmergenza: String(item.contactoEmergencia || item.tutor || '').trim(),
        saluteNoteMediche: String(item.saluteNoteMediche || '').trim(),
        indirizzo: String(item.direccion || '').trim(),
        certificatoMedico: 'Da consegnare',
        tesseramentoUisp: 'In attesa',
        statoQuota: 'Nuovo iscritto',
        noteFamiglia: String(item.noteFamiglia || '').trim(),
        passaportoSportivo: 'Da richiedere',
        certOk: false,
        asdSemaforo: { tesseraOk: false, certOk: false, ammissioneOk: false }
      };
      db.students.push(student);
      imported.push({ id: newId, cognomeNome: fullName, sede, turno, grado });
    }

    res = okResponse(action, reqId, {
      importedCount: imported.length,
      skippedCount: skipped.length,
      invalidCount: invalid.length,
      imported: imported.slice(0, 50),
      skipped: skipped.slice(0, 30),
      invalid: invalid.slice(0, 30)
    });
  } else if (action === 'PWA_MERGE_STUDENTS') {
    const keepId = String(payload?.keepId || '').trim();
    const mergeId = String(payload?.mergeId || '').trim();
    const list = db.students || [];
    const keepIdx = list.findIndex((s) => s.id === keepId);
    const srcIdx = list.findIndex((s) => s.id === mergeId);
    if (keepIdx < 0 || srcIdx < 0 || keepId === mergeId) {
      res = { ok: false, errorCode: 'NOT_FOUND', error: 'No se encontraron ambas fichas para combinar.' };
    } else {
      const merged = mergeStudentObjects(list[keepIdx], list[srcIdx]);
      list[keepIdx] = merged;
      list.splice(srcIdx, 1);
      (db.movimientos || []).forEach((m) => {
        if (m.idAlumno === mergeId) {
          m.idAlumno = keepId;
          m.allievo = merged.cognomeNome;
        }
      });
      if (Array.isArray(db.cuotasAlumnos)) {
        db.cuotasAlumnos = db.cuotasAlumnos.filter((c) => c.id !== mergeId);
      }
      if (Array.isArray(db.examen?.candidatos)) {
        db.examen.candidatos.forEach((c) => {
          if (c.idAlumno === mergeId) {
            c.idAlumno = keepId;
            c.allievo = merged.cognomeNome;
          }
        });
      }
      res = okResponse(action, reqId, { merged: true, keepId, removedId: mergeId, fullName: merged.cognomeNome });
    }
  } else if (action === 'PWA_GET_FEEDBACK') {
    const items = Array.isArray(db.feedbackRequests) ? db.feedbackRequests : [];
    res = okResponse(action, reqId, {
      isAdminView: true,
      pendingCount: items.filter((i) => i.status !== 'Resuelto').length,
      items
    });
  } else if (action === 'PWA_CREATE_FEEDBACK') {
    if (!Array.isArray(db.feedbackRequests)) db.feedbackRequests = [];
    const item = {
      id: `FB-DEMO-${Date.now().toString(36).toUpperCase()}`,
      tenantId: 'demo',
      userDisplayName: 'Sabonim Demo',
      category: String(payload?.category || 'Mejora'),
      title: String(payload?.title || 'Sugerencia').trim(),
      detail: String(payload?.detail || '').trim(),
      status: 'Pendiente',
      adminReply: '',
      createdAt: new Date().toISOString()
    };
    db.feedbackRequests.unshift(item);
    res = okResponse(action, reqId, { item });
  } else if (action === 'PWA_GET_SUPERIOR_NOTICES') {
    if (!Array.isArray(db.superiorNotices)) {
      db.superiorNotices = [
        {
          id: 'NOT-DEMO-1',
          instructorId: 'demo_inst',
          tenantId: 'demo_inst',
          instructorName: 'Sabonim Demo',
          superiorId: 'pablo',
          category: 'Novedad',
          priority: 'normal',
          title: 'Turno infantil sede centro completo',
          message: 'Aviso operativo sin datos de alumnos: se completó el cupo del turno martes y jueves.',
          status: 'Pendiente',
          reply: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      ];
    }
    const items = db.superiorNotices;
    res = okResponse(action, reqId, {
      canManage: true,
      superiorId: 'pablo',
      superiorName: 'Sabonim Pablo Gil',
      pendingCount: items.filter((i) => i.status === 'Pendiente').length,
      totalCount: items.length,
      items,
      inboxItems: items,
      sentItems: items.filter((i) => i.tenantId === 'demo')
    });
  } else if (action === 'PWA_CREATE_SUPERIOR_NOTICE') {
    if (!Array.isArray(db.superiorNotices)) db.superiorNotices = [];
    const nowIso = new Date().toISOString();
    const item = {
      id: `NOT-DEMO-${Date.now().toString(36).toUpperCase()}`,
      instructorId: 'demo',
      tenantId: 'demo',
      instructorName: 'Sabonim Demo',
      superiorId: 'pablo',
      category: String(payload?.category || 'Novedad'),
      priority: ['baja', 'normal', 'alta'].includes(String(payload?.priority || '').toLowerCase())
        ? String(payload.priority).toLowerCase()
        : 'normal',
      title: String(payload?.title || 'Novedad').trim(),
      message: String(payload?.message || '').trim(),
      status: 'Pendiente',
      reply: '',
      createdAt: nowIso,
      updatedAt: nowIso
    };
    db.superiorNotices.unshift(item);
    res = okResponse(action, reqId, { item });
  } else if (action === 'PWA_UPDATE_SUPERIOR_NOTICE_STATUS') {
    if (!Array.isArray(db.superiorNotices)) db.superiorNotices = [];
    const nt = db.superiorNotices.find((i) => i.id === payload?.id);
    if (!nt) return errResponse(action, reqId, 'NOT_FOUND', 'Aviso no encontrado.');
    if (['Pendiente', 'Leído', 'Resuelto'].includes(String(payload?.status || ''))) {
      nt.status = String(payload.status);
    }
    if (payload?.reply !== undefined) nt.reply = String(payload.reply || '').trim();
    nt.updatedAt = new Date().toISOString();
    const items = db.superiorNotices;
    res = okResponse(action, reqId, {
      canManage: true,
      pendingCount: items.filter((i) => i.status === 'Pendiente').length,
      totalCount: items.length,
      items,
      inboxItems: items,
      sentItems: items.filter((i) => i.tenantId === 'demo'),
      item: nt
    });
  } else if (action === 'PWA_PROVA_UPDATE_STATUS') {
    const { provaId, stato, noteInterne } = payload;
    const prova = db.pendingTrials.find((p) => p.provaId === provaId);
    if (!prova) {
      return errResponse(action, reqId, 'NOT_FOUND', 'Prueba no encontrada.');
    }
    if (stato) prova.stato = stato;
    if (noteInterne !== undefined) prova.noteInterne = noteInterne;
    res = okResponse(action, reqId, { prova });
  } else if (action === 'PWA_GET_EXAMEN') {
    const ex = db.examen;
    const totales = computeExamenTotales(ex);
    res = okResponse(action, reqId, {
      evento: ex.evento,
      gastos: ex.gastos,
      candidatos: ex.candidatos,
      totales
    });
  } else if (action === 'PWA_EXAM_UPDATE_CANDIDATE') {
    const { idAlumno, fields = {} } = payload;
    const cand = db.examen.candidatos.find((c) => c.idAlumno === idAlumno);
    if (!cand) {
      return errResponse(action, reqId, 'NOT_FOUND', 'Candidato no encontrado.');
    }
    if (fields.firmaCartacea !== undefined && cand.hasDomanda === false) {
      return errResponse(action, reqId, 'NOT_FOUND', 'No existe Domanda en ESAME_DOMANDE_PRIV para ' + idAlumno);
    }
    Object.assign(cand, fields);
    if (fields.firmaCartacea !== undefined && cand.domanda) {
      cand.domanda.firmaCartacea = fields.firmaCartacea === 'SÍ';
    }
    const stMatch = db.students.find((s) => s.id === idAlumno);
    if (stMatch) {
      if (fields.passaportoStu !== undefined) stMatch.passaportoSportivo = fields.passaportoStu;
      if (fields.aptoMedico !== undefined) {
        stMatch.aptoMedico = fields.aptoMedico;
        cand.certOk = fields.aptoMedico === 'OK';
      }
      if (fields.libretaEstado !== undefined) stMatch.libretaEstado = fields.libretaEstado;
    }
    cand.total =
      Number(db.examen.evento.tarifaExamen || 50) +
      (cand.passaporto === 'SÍ' ? Number(db.examen.evento.tarifaPassaporto || 30) : 0);
    res = okResponse(action, reqId, {
      candidato: { ...cand },
      totales: computeExamenTotales(db.examen)
    });
  } else if (action === 'PWA_EXAM_SAVE_EXPENSE') {
    const { mode, row, concepto, categoria = 'General', costo = 0, notas = '' } = payload;
    if (mode === 'DELETE') {
      db.examen.gastos = db.examen.gastos.filter((g) => Number(g.row) !== Number(row));
    } else {
      const numCosto = Math.abs(Number(costo || 0));
      if (!concepto || !(numCosto > 0)) {
        return errResponse(action, reqId, 'VALIDATION_ERROR', 'Concepto y costo son obligatorios.');
      }
      const nextRow = db.examen.gastos.reduce((acc, g) => Math.max(acc, Number(g.row) || 4), 4) + 1;
      db.examen.gastos.push({ row: nextRow, concepto, categoria, costo: numCosto, notas });
    }
    res = okResponse(action, reqId, {
      gastos: db.examen.gastos,
      totales: computeExamenTotales(db.examen)
    });
  } else if (action === 'PWA_GET_STOCK') {
    const includeArchived = Boolean(payload && payload.includeArchived);
    const items = db.stock
      .filter((item) => {
        if (includeArchived) return true;
        const n = String(item.asignadoNota || '').toLowerCase();
        return !n.includes('consegnato') && !n.includes('uso personale') && !n.includes('tarifa');
      })
      .map((item) => ({ ...item, precio: item.precio !== undefined ? String(item.precio) : '' }));
    res = okResponse(action, reqId, {
      items,
      pedidos: db.pedidosMaterial,
      materialShowPrices: db.materialShowPrices === true
    });
  } else if (action === 'PWA_TOGGLE_MATERIAL_PRICES') {
    const nextVal = typeof payload?.showPrices === 'boolean' ? payload.showPrices : !(db.materialShowPrices === true);
    db.materialShowPrices = nextVal;
    saveDb(db);
    res = okResponse(action, reqId, {
      materialShowPrices: nextVal
    });
  } else if (action === 'PWA_STOCK_UPDATE') {
    const { mode = 'UPDATE', row, articulo, categoria = 'Dobok', disponible = 0, inArrivo = 0, asignadoNota = '', precio = '' } = payload;
    if (mode === 'CREATE') {
      if (!articulo) return errResponse(action, reqId, 'VALIDATION_ERROR', 'Artículo obligatorio.');
      const nextRow = db.stock.reduce((acc, s) => Math.max(acc, Number(s.row) || 1), 1) + 1;
      const item = {
        row: nextRow,
        articulo,
        categoria,
        disponible: Math.max(0, Number(disponible || 0)),
        inArrivo: Math.max(0, Number(inArrivo || 0)),
        asignadoNota,
        precio: precio !== undefined && precio !== null ? String(precio) : ''
      };
      db.stock.push(item);
      res = okResponse(action, reqId, { item });
    } else {
      const item = db.stock.find((s) => Number(s.row) === Number(row));
      if (!item) return errResponse(action, reqId, 'NOT_FOUND', 'Artículo no encontrado.');
      if (payload.articulo !== undefined) item.articulo = payload.articulo;
      if (payload.categoria !== undefined) item.categoria = payload.categoria;
      if (payload.disponible !== undefined) item.disponible = Math.max(0, Number(payload.disponible));
      if (payload.inArrivo !== undefined) item.inArrivo = Math.max(0, Number(payload.inArrivo));
      if (payload.asignadoNota !== undefined) item.asignadoNota = payload.asignadoNota;
      if (payload.precio !== undefined) item.precio = payload.precio === null ? '' : String(payload.precio);
      res = okResponse(action, reqId, { item: { ...item, precio: String(item.precio ?? '') } });
    }
  } else if (action === 'PWA_MATERIAL_UPDATE_STATUS') {
    const { pedidoId, stato, noteInterne } = payload;
    const ped = db.pedidosMaterial.find((p) => p.pedidoId === pedidoId);
    if (!ped) return errResponse(action, reqId, 'NOT_FOUND', 'Pedido no encontrado.');
    if (stato) ped.stato = stato;
    if (noteInterne !== undefined) ped.noteInterne = noteInterne;
    res = okResponse(action, reqId, { pedido: ped });
  } else if (action === 'PWA_GET_HOY') {
    const serverDate = todayIsoRome();
    const sugId = suggestGroupId(serverDate);
    const sugGrp = ATTENDANCE_GROUPS.find((g) => g.id === sugId) || ATTENDANCE_GROUPS[0];
    const cuo = buildCuotasAlertas(db);
    const totEx = computeExamenTotales(db.examen);
    res = okResponse(action, reqId, {
      serverDate,
      suggestedGroup: { id: sugGrp.id, label: sugGrp.label, sede: sugGrp.sede },
      birthdaysToday: [
        { id: 'AR-001', nome: 'Rossi Lorenzo', eta: 9, sede: "Paso Pa'Lante", cellulare: '39000111001' }
      ],
      calendarToday: [
        { title: 'Clase Kids — Paso Pa\'Lante', start: '17:30', end: '18:30', location: "Paso Pa'Lante" },
        { title: 'Clase Ragazzi — Paso Pa\'Lante', start: '18:30', end: '19:30', location: "Paso Pa'Lante" }
      ],
      cajaResumen: {
        totalDisponible: totalDisponible(db.cuentas),
        efectivo: Number(db.cuentas.Efectivo || 0),
        banco: Number(db.cuentas['Banco Personal'] || 0),
        asd: Number(db.cuentas['Cuenta ASD'] || 0)
      },
      cuotasCounts: {
        vencidos: cuo.vencidos.length,
        esteMes: cuo.esteMes.length,
        proximoMes: cuo.proximoMes.length
      },
      pendingTrialsCount: db.pendingTrials.filter((t) => t.stato === 'Prenotata').length,
      nextExamen: db.examen?.evento
        ? {
            fecha: db.examen.evento.fecha,
            evento: db.examen.evento.evento,
            sede: db.examen.evento.sede,
            pagados: totEx.pagados,
            totalCandidatos: totEx.totalCandidatos
          }
        : null
    });
  } else if (action === 'PWA_CAJA_EDIT_MOVEMENT') {
    const { row, origFecha, origTipo, tipo, importe, metodo, detalle, adjustCaja = true } = payload;
    const mov = db.movimientos.find((m) => Number(m.row) === Number(row));
    if (!mov) return errResponse(action, reqId, 'NOT_FOUND', 'Movimiento no encontrado.');
    if ((origFecha && mov.fecha !== origFecha) || (origTipo && mov.tipo !== origTipo)) {
      return errResponse(action, reqId, 'CONFLICT', 'El movimiento cambió en la planilla. Actualizá primero.');
    }
    const oldImporte = Number(mov.importe || 0);
    const oldCuenta = detectCuentaFromMetodo(mov.metodo);
    if (adjustCaja && oldCuenta) {
      db.cuentas[oldCuenta] = Number(db.cuentas[oldCuenta] || 0) - oldImporte;
    }
    if (tipo !== undefined) mov.tipo = tipo;
    if (importe !== undefined) mov.importe = Number(importe);
    if (metodo !== undefined) mov.metodo = metodo;
    if (detalle !== undefined) mov.detalle = detalle;
    const newCuenta = detectCuentaFromMetodo(mov.metodo);
    if (adjustCaja && newCuenta) {
      db.cuentas[newCuenta] = Number(db.cuentas[newCuenta] || 0) + Number(mov.importe || 0);
      db.cuentas.updatedAt = nowFormattedIt();
    }
    res = okResponse(action, reqId, {
      cuentas: { ...db.cuentas },
      totalDisponible: totalDisponible(db.cuentas),
      movement: { ...mov }
    });
  } else if (action === 'PWA_CAJA_DELETE_MOVEMENT') {
    const { row, origFecha, origTipo, adjustCaja = true } = payload;
    const idx = db.movimientos.findIndex((m) => Number(m.row) === Number(row));
    if (idx === -1) return errResponse(action, reqId, 'NOT_FOUND', 'Movimiento no encontrado.');
    const mov = db.movimientos[idx];
    if ((origFecha && mov.fecha !== origFecha) || (origTipo && mov.tipo !== origTipo)) {
      return errResponse(action, reqId, 'CONFLICT', 'El movimiento cambió en la planilla.');
    }
    if (adjustCaja) {
      const acc = detectCuentaFromMetodo(mov.metodo);
      if (acc) {
        db.cuentas[acc] = Number(db.cuentas[acc] || 0) - Number(mov.importe || 0);
        db.cuentas.updatedAt = nowFormattedIt();
      }
    }
    db.movimientos.splice(idx, 1);
    res = okResponse(action, reqId, {
      cuentas: { ...db.cuentas },
      totalDisponible: totalDisponible(db.cuentas),
      deletedRow: Number(row)
    });
  } else if (action === 'PWA_EXAM_ADD_CANDIDATE') {
    const { idAlumno, grupo, gradoAspira } = payload;
    const st = db.students.find((s) => s.id === idAlumno);
    if (!st) return errResponse(action, reqId, 'NOT_FOUND', 'Alumno no encontrado.');
    if (db.examen.candidatos.some((c) => c.idAlumno === idAlumno)) {
      return errResponse(action, reqId, 'ALREADY_EXISTS', 'El alumno ya está inscripto en el examen.');
    }
    let resolvedPassaporto;
    if (payload.passaporto === undefined || payload.passaporto === null || payload.passaporto === '') {
      resolvedPassaporto = String(st.passaportoSportivo || '').toLowerCase().includes('richiedere') ? 'SÍ' : 'NO';
    } else if (typeof payload.passaporto === 'boolean') {
      resolvedPassaporto = payload.passaporto ? 'SÍ' : 'NO';
    } else {
      const s = String(payload.passaporto).trim().toUpperCase();
      resolvedPassaporto = s === 'SÍ' || s === 'SI' || s === 'TRUE' || s === '1' ? 'SÍ' : 'NO';
    }
    const turnoLow = String(st.turno || '').toLowerCase();
    const resolvedGrupo =
      String(grupo || '').trim() ||
      (turnoLow.includes('kid') || turnoLow.includes('cadett') ? '1° Grupo (19:30)' : '2° Grupo (20:30)');
    const total =
      Number(db.examen.evento.tarifaExamen || 50) +
      (resolvedPassaporto === 'SÍ' ? Number(db.examen.evento.tarifaPassaporto || 30) : 0);
    const candidato = {
      idAlumno: st.id,
      alumno: st.cognomeNome,
      sede: st.sede,
      grupo: resolvedGrupo,
      gradoActual: st.grado,
      gradoAspira: gradoAspira || 'Siguiente grado',
      planilla: 'NO',
      pagado: 'NO',
      passaporto: resolvedPassaporto,
      passaportoStu: st.passaportoSportivo || 'Da richiedere',
      total,
      clases: 0,
      certOk: Boolean(st.certOk),
      seguroUisp: 'In regola',
      asd: { status: 'unknown', motivo: 'ASD sin datos' },
      aprobado: 'Pendiente',
      firmaCartacea: 'NO',
      hasDomanda: false,
      domanda: null,
      notas: ''
    };
    db.examen.candidatos.push(candidato);
    res = okResponse(action, reqId, {
      candidato,
      totales: computeExamenTotales(db.examen)
    });
  } else if (action === 'PWA_AI_EXTRACT_STUDENTS') {
    const mode = String(payload?.mode || 'auto').trim().toLowerCase();
    if (mode === 'voice') {
      const txt = String(payload?.text || '').trim();
      if (!txt) return errResponse(action, reqId, 'VALIDATION_ERROR', 'Dictá o escribí los alumnos antes de interpretar.');
      const segs = txt
        .replace(/\b(?:siguiente\s+alumno|pr[oó]ximo\s+alumno|otro\s+alumno|siguiente|pr[oó]ximo)\b/gi, '\n')
        .replace(/[;\r]+/g, '\n')
        .replace(/\.\s+(?=[A-ZÁÉÍÓÚÑa-záéíóúñ])/g, '\n')
        .split('\n')
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
      const rows = segs.map((seg) => {
        const telM = seg.match(/(?:\b(?:tel[eé]fono|tel|cel|whatsapp|wsp)\s*:?\s*)?(\+?\d[\d\s\-]{6,14}\d)/i);
        const tel = telM ? telM[1].replace(/\s+/g, '') : '';
        const beltM = seg.match(/\b(?:(?:10|[1-9])\s*[°oº]?\s*(?:kup|gup|dan)|blanco|amarillo|verde|azul|rojo|negro)\b/i);
        const grado = beltM ? normalizeBeltPreview(beltM[0]) : '10° Kup (Blanco)';
        const clean = seg
          .replace(telM ? telM[0] : '', ' ')
          .replace(beltM ? beltM[0] : '', ' ')
          .replace(/\b(?:tel[eé]fono|tel|cel|whatsapp|wsp|turno\s+\w+|cintur[oó]n|grado|alumno|agregar)\b/gi, ' ')
          .replace(/[,:\-]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const parts = clean.split(' ').filter(Boolean);
        return {
          apellido: parts.length > 1 ? parts[0] : '',
          nombre: parts.length > 1 ? parts.slice(1).join(' ') : (parts[0] || 'Alumno'),
          grado,
          cellulare: tel,
          dni: '',
          dataDiNascita: '',
          sede: '',
          turno: /infantil/i.test(seg) ? 'Infantil' : /adult/i.test(seg) ? 'Adultos' : '',
          tutor: '',
          tutorTelefono: '',
          email: '',
          noteFamiglia: '',
          dudosos: parts.length < 2 ? ['apellido'] : []
        };
      });
      res = okResponse(action, reqId, {
        docType: 'voice',
        rows: rows.length
          ? rows
          : [
              { apellido: 'Pérez', nombre: 'Lucas', grado: '8° Kup (Amarillo)', cellulare: '2615551234', dni: '', dataDiNascita: '', sede: '', turno: 'Infantil', tutor: '', tutorTelefono: '', email: '', noteFamiglia: '', dudosos: [] },
              { apellido: 'Gómez', nombre: 'Sofía', grado: '10° Kup (Blanco)', cellulare: '2614449876', dni: '', dataDiNascita: '', sede: '', turno: '', tutor: '', tutorTelefono: '', email: '', noteFamiglia: '', dudosos: [] }
            ],
        advertencias: [],
        engine: 'demo'
      });
    } else {
      const imgs = Array.isArray(payload?.images) ? payload.images : [];
      if (!imgs.length) return errResponse(action, reqId, 'VALIDATION_ERROR', 'Seleccioná al menos una foto.');
      res = okResponse(action, reqId, {
        docType: mode === 'ficha' ? 'ficha' : 'lista',
        rows: [
          {
            apellido: 'Pérez',
            nombre: 'Lucas',
            grado: '8° Kup (Amarillo)',
            cellulare: '2615551234',
            dni: '46123456',
            dataDiNascita: '14/05/2014',
            sede: SEDES[0],
            turno: '',
            tutor: 'Martín Pérez',
            tutorTelefono: '2615550001',
            email: '',
            noteFamiglia: '',
            dudosos: ['cellulare']
          },
          {
            apellido: 'Gómez',
            nombre: 'Sofía',
            grado: '10° Kup (Blanco)',
            cellulare: '2614449876',
            dni: '48987654',
            dataDiNascita: '03/09/2016',
            sede: SEDES[0],
            turno: '',
            tutor: '',
            tutorTelefono: '',
            email: '',
            noteFamiglia: '',
            dudosos: []
          },
          {
            apellido: 'Martínez',
            nombre: 'Mateo',
            grado: '6° Kup (Verde)',
            cellulare: '2613337788',
            dni: '',
            dataDiNascita: '',
            sede: SEDES[0],
            turno: '',
            tutor: '',
            tutorTelefono: '',
            email: '',
            noteFamiglia: '',
            dudosos: []
          }
        ],
        advertencias: ['Modo Demo: revisá la celda marcada en amarillo antes de continuar.'],
        engine: 'demo'
      });
    }
  } else if (action === 'PWA_AI_ANALYZE_IMAGE') {
    const imgs = Array.isArray(payload?.images) ? payload.images : [];
    if (!imgs.length) return errResponse(action, reqId, 'VALIDATION_ERROR', 'Seleccioná al menos una foto.');
    const cap = String(payload?.caption || '').toLowerCase();
    if (/gasto|ticket|factura|compra|ferreter/.test(cap)) {
      res = okResponse(action, reqId, {
        intent: 'caja_expense',
        docType: 'ticket',
        reply: 'Detecté un ticket de gasto por **25 €** (Efectivo · Ferretería / Material Dojang). Confirmá o ajustá antes de guardar.',
        rows: [],
        actions: [{ tool: 'UPDATE_CAJA', isIncome: false, amount: 25, account: 'Efectivo', concept: 'Compra material Dojang (ticket)' }],
        advertencias: [],
        engine: 'demo'
      });
    } else if (/cuota|pago|transfer|comprobante/.test(cap)) {
      res = okResponse(action, reqId, {
        intent: 'caja_fee',
        docType: 'comprobante',
        reply: 'Detecté un comprobante de cuota de **Rossi Lorenzo** por **50 €** (Banco Personal).',
        rows: [],
        actions: [{ tool: 'RECORD_STUDENT_FEE', studentId: 'AR-001', studentName: 'Rossi Lorenzo', amount: 50, metodo: 'Banco Personal', concept: 'Cuota mensual' }],
        advertencias: [],
        engine: 'demo'
      });
    } else if (/rapido|dos|\b2\b/.test(cap)) {
      res = okResponse(action, reqId, {
        intent: 'students',
        docType: 'lista',
        reply: 'Leí **2 alumnos** claros de la foto. Confirmá directo o editá antes de guardar.',
        rows: [
          {
            apellido: 'Pérez',
            nombre: 'Lucas',
            grado: '8° Kup (Amarillo)',
            cellulare: '2615551234',
            dni: '46123456',
            dataDiNascita: '',
            sede: SEDES[0],
            turno: '',
            tutor: '',
            tutorTelefono: '',
            email: '',
            noteFamiglia: '',
            dudosos: []
          },
          {
            apellido: 'Gómez',
            nombre: 'Sofía',
            grado: '6° Kup (Verde)',
            cellulare: '2614449876',
            dni: '',
            dataDiNascita: '',
            sede: SEDES[0],
            turno: '',
            tutor: '',
            tutorTelefono: '',
            email: '',
            noteFamiglia: '',
            dudosos: []
          }
        ],
        actions: [],
        advertencias: [],
        engine: 'demo'
      });
    } else {
      res = okResponse(action, reqId, {
        intent: 'students',
        docType: 'lista',
        reply: 'Leí **3 alumnos** de la foto (1 dato marcado para revisar).',
        rows: [
          {
            apellido: 'Pérez',
            nombre: 'Lucas',
            grado: '8° Kup (Amarillo)',
            cellulare: '2615551234',
            dni: '46123456',
            dataDiNascita: '14/05/2014',
            sede: SEDES[0],
            turno: '',
            tutor: 'Martín Pérez',
            tutorTelefono: '2615550001',
            email: '',
            noteFamiglia: '',
            dudosos: ['cellulare']
          },
          {
            apellido: 'Gómez',
            nombre: 'Sofía',
            grado: '10° Kup (Blanco)',
            cellulare: '2614449876',
            dni: '48987654',
            dataDiNascita: '03/09/2016',
            sede: SEDES[0],
            turno: '',
            tutor: '',
            tutorTelefono: '',
            email: '',
            noteFamiglia: '',
            dudosos: []
          },
          {
            apellido: 'Martínez',
            nombre: 'Mateo',
            grado: '6° Kup (Verde)',
            cellulare: '2613337788',
            dni: '',
            dataDiNascita: '',
            sede: SEDES[0],
            turno: '',
            tutor: '',
            tutorTelefono: '',
            email: '',
            noteFamiglia: '',
            dudosos: []
          }
        ],
        actions: [],
        advertencias: ['Modo Demo: revisá la celda marcada en amarillo antes de continuar.'],
        engine: 'demo'
      });
    }
  } else if (action === 'PWA_AI_CHAT') {
    const msg = String(payload.message || '').trim();
    if (!msg) return errResponse(action, reqId, 'VALIDATION_ERROR', 'Escribí un mensaje para la IA.');
    const low = msg.toLowerCase();
    const totalDisp = totalDisponible(db.cuentas);
    const alertas = buildCuotasAlertas(db);
    const openTasks = (db.demoTasks || []).filter((t) => !t.done);
    let reply = '';
    let actions = [];

    if (/tarea|recorda|pendiente|anot/.test(low) && /(agrega|anota|suma|crea|nueva|comprar|hacer)/.test(low)) {
      const cleaned = msg.replace(/^(por favor\s+)?(agrega(r|me)?|anota(r|me)?|crea(r)?|suma(r)?)\s+(una\s+)?(tarea|pendiente)\s*:?\s*/i, '').trim() || msg;
      reply = `Puedo anotar esta tarea en Drive (**pendientes.md**): **"${cleaned}"**. Confirmá abajo para guardarla.`;
      actions = [{ tool: 'ADD_TASK', taskText: cleaned }];
    } else if (/(agrega|carga|anota|nuevo|sumar|alta)/.test(low) && /(alumno|alumna|chico|estudiante|kup|dan|cintur)/.test(low)) {
      const telM = msg.match(/(?:\b(?:tel[eé]fono|tel|cel|whatsapp|wsp)\s*:?\s*)?(\+?\d[\d\s\-]{6,14}\d)/i);
      const tel = telM ? telM[1].replace(/\s+/g, '') : '';
      const beltM = msg.match(/\b(?:(?:10|[1-9])\s*[°oº]?\s*(?:kup|gup|dan)|blanco|amarillo|verde|azul|rojo|negro)\b/i);
      const grado = beltM ? normalizeBeltPreview(beltM[0]) : '10° Kup (Blanco)';
      const cleanName = msg
        .replace(telM ? telM[0] : '', ' ')
        .replace(beltM ? beltM[0] : '', ' ')
        .replace(/\b(?:por favor|agrega(r)?|carga(r)?|anota(r)?|sumar|alta|nuevo|nueva|alumno|alumna|tel[eé]fono|tel|cel|turno\s+\w+|cintur[oó]n|grado)\b/gi, ' ')
        .replace(/[,:\-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() || 'Alumno Nuevo';
      reply = `Preparé el alta de **${cleanName}** (${grado}${tel ? `, tel ${tel}` : ''}). Confirmá abajo para guardarlo.`;
      actions = [{ tool: 'UPSERT_STUDENT', cognomeNome: cleanName, sede: SEDES[0], grado, cellulare: tel }];
    } else if (/gasto|cobr|pago|caja|ingres/.test(low) && /\d+/.test(low)) {
      const amtMatch = low.match(/(\d+(?:[.,]\d+)?)/);
      const amount = amtMatch ? parseFloat(amtMatch[1].replace(',', '.')) : 20;
      const isIncome = /cobr|ingres/.test(low);
      const account = /asd/.test(low) ? 'asd' : (/banco/.test(low) ? 'banco' : 'efectivo');
      reply = `Preparé el movimiento en Caja (${isIncome ? '+' : '-'}${amount} € en **${account.toUpperCase()}**): **"${msg}"**. Confirmá para aplicarlo.`;
      actions = [{ tool: 'UPDATE_CAJA', amount, isIncome, account, concept: msg }];
    } else if (/qu[ií]en.*cuota|debe|vencid/.test(low)) {
      const names = (alertas.vencidos || []).map((a) => `${a.alumno} (${a.sede})`).join(', ');
      reply = `**Cuotas alertas hoy:**\n- Vencidas: ${alertas.vencidos.length}${names ? ` (${names})` : ''}\n- Este mes: ${alertas.esteMes.length}\n- Próximo mes: ${alertas.proximoMes.length}`;
    } else if (/tarea|pendiente|urgente/.test(low)) {
      const list = openTasks.length
        ? openTasks.map((t, i) => `${i + 1}. [${t.bucket}] ${t.text}`).join('\n')
        : 'No tenés tareas abiertas en este momento.';
      reply = `**Tus tareas activas (${openTasks.length}):**\n${list}`;
    } else if (/resumen|hoy|caja|saldo|cu[aá]nto/.test(low)) {
      const volKm = (db.volanteo || []).reduce((s, r) => s + Number(r.distanciaKm || 0), 0).toFixed(2);
      reply = `**Resumen rápido Dojang (Demo):**\n- Caja disponible: **${totalDisp} €** (Efectivo ${db.cuentas.Efectivo} € · Banco ${db.cuentas['Banco Personal']} € · ASD ${db.cuentas['Cuenta ASD']} €)\n- Cuotas vencidas: **${alertas.vencidos.length}**\n- Tareas abiertas: **${openTasks.length}**\n- Volanteo acumulado: **${(db.volanteo || []).length} rutas** (${volKm} km)`;
    } else {
      reply = `Recibí: **"${msg}"**.\nPodés pedirme:\n- **Resumen hoy** o estado de Caja\n- **Tareas urgentes** o **Agregar tarea ...**\n- **¿Quién debe cuota?**\n- **Registrar gasto 25 € efectivo compra cinta**`;
    }

    res = okResponse(action, reqId, { reply, actions });
  } else if (action === 'PWA_AI_EXECUTE') {
    const actions = Array.isArray(payload.actions) ? payload.actions : [];
    const logs = [];
    for (const act of actions) {
      if (!act || !act.tool) continue;
      if (act.tool === 'ADD_TASK') {
        const taskText = String(act.taskText || act.text || '').trim();
        if (taskText) {
          db.demoTasks = db.demoTasks || [];
          db.demoTasks.unshift({ id: 'T-' + Date.now(), text: taskText, bucket: 'urgente', done: false });
          logs.push(`✅ Tarea guardada: "${taskText}"`);
        }
      } else if (act.tool === 'COMPLETE_TASK') {
        const kw = String(act.keyword || '').toLowerCase();
        const found = (db.demoTasks || []).find((t) => !t.done && t.text.toLowerCase().includes(kw));
        if (found) {
          found.done = true;
          logs.push(`✅ Tarea completada: "${found.text}"`);
        } else {
          logs.push('⚠️ No se encontró tarea coincidente.');
        }
      } else if (act.tool === 'UPDATE_CAJA') {
        const amt = Math.abs(parseFloat(act.amount) || 0);
        const isInc = Boolean(act.isIncome);
        const accRaw = String(act.account || '').toLowerCase();
        const acc = /asd/.test(accRaw) ? 'Cuenta ASD' : (/banco/.test(accRaw) ? 'Banco Personal' : 'Efectivo');
        if (amt > 0) {
          db.cuentas[acc] = Math.round(((db.cuentas[acc] || 0) + (isInc ? amt : -amt)) * 100) / 100;
          db.movimientos.unshift({
            row: db.movimientos.length + 12,
            fecha: nowFormattedIt(),
            alumnoId: 'CAJA',
            alumno: '—',
            sede: 'Arezzo',
            tipo: `${isInc ? 'INGRESO' : 'GASTO'}: ${act.concept || 'IA PWA'}`,
            importe: isInc ? amt : -amt,
            metodo: acc === 'Efectivo' ? 'Contanti' : (acc === 'Banco Personal' ? 'Banco Personal' : 'Conto ASD'),
            account: accRaw || 'efectivo',
            dettaglio: 'Acción Chat IA (Demo)',
            affectsCajaDefault: true
          });
          logs.push(`✅ Caja actualizada (${isInc ? '+' : '-'}${amt} € en ${acc})`);
        }
      } else if (act.tool === 'RECORD_STUDENT_FEE') {
        const amt = Math.abs(parseFloat(act.amount) || 0);
        const metRaw = String(act.metodo || '').toLowerCase();
        const acc = /asd/.test(metRaw) ? 'Cuenta ASD' : (/banco|bonif|transf/.test(metRaw) ? 'Banco Personal' : 'Efectivo');
        const st = db.students.find(
          (s) =>
            (act.studentId && s.id === act.studentId) ||
            (act.studentName && s.cognomeNome.toLowerCase().includes(String(act.studentName).toLowerCase()))
        );
        if (amt > 0 && st) {
          db.cuentas[acc] = Math.round(((db.cuentas[acc] || 0) + amt) * 100) / 100;
          db.movimientos.unshift({
            row: db.movimientos.length + 12,
            fecha: nowFormattedIt(),
            alumnoId: st.id,
            alumno: st.cognomeNome,
            sede: st.sede,
            tipo: `ABBONAMENTO: ${act.concept || 'Cuota'}`,
            importe: amt,
            metodo: act.metodo || acc,
            account: acc === 'Efectivo' ? 'efectivo' : (acc === 'Banco Personal' ? 'banco' : 'asd'),
            dettaglio: 'Cobro desde Chat IA (Demo)',
            affectsCajaDefault: true
          });
          st.cuotaEstado = 'Al día';
          st.statoQuota = 'Al día';
          logs.push(`✅ Cuota registrada (${st.cognomeNome} · +${amt} €)`);
        } else {
          logs.push(`⚠️ No se encontró el alumno "${act.studentName || ''}".`);
        }
      } else if (act.tool === 'UPSERT_STUDENT') {
        const name = String(act.cognomeNome || '').trim();
        if (name) {
          const maxNum = db.students.reduce((acc, s) => {
            const n = parseInt(String(s.id).replace('AR-', ''), 10);
            return Number.isNaN(n) ? acc : Math.max(acc, n);
          }, 0);
          const newId = `AR-${String(maxNum + 1).padStart(3, '0')}`;
          db.students.unshift({
            id: newId,
            cognomeNome: name,
            nomeBreve: name.split(' ').pop() || name,
            sede: act.sede || SEDES[0],
            turno: act.turno || ATTENDANCE_GROUPS[0].id,
            grado: act.grado || '10° Kup (Blanco)',
            stato: 'Attivo',
            modalitaPagamento: 'Mensual',
            dataDiNascita: act.dataDiNascita || '',
            cellulare: act.cellulare || '',
            certificatoMedico: 'Da consegnare',
            tesseramentoUisp: 'In attesa',
            statoQuota: 'Nuovo iscritto',
            noteFamiglia: act.noteFamiglia || '',
            certOk: false,
            asdSemaforo: { tesseraOk: false, certOk: false, ammissioneOk: false }
          });
          logs.push(`✅ Alumno guardado: ${name} (${newId})`);
        }
      } else if (act.tool === 'CREATE_CALENDAR_EVENT') {
        logs.push(`📅 Evento agendado: ${act.title || 'Evento'}`);
      }
    }
    res = okResponse(action, reqId, {
      message: logs.join(' · ') || '✅ Acciones ejecutadas.',
      logs
    });
  } else if (action === 'PWA_GET_MENDOZA') {
    const mendoza = db.mendoza || [];
    const totalArgSedes = mendoza.reduce((s, r) => s + Number(r.sedes || 0), 0);
    const totalArgAlumnos = mendoza.reduce((s, r) => s + Number(r.allievi || 0), 0);
    res = okResponse(action, reqId, {
      mendoza,
      mendozaLiq: db.mendozaLiq || { saldoPendienteARS: 0, totalDevengadoARS: 0, eventos: [], informativos: [] },
      totalArgAlumnos,
      totalArgSedes,
      updatedAt: nowFormattedIt()
    });
  } else if (action === 'PWA_GET_VOLANTEO') {
    res = okResponse(action, reqId, {
      routes: db.volanteo || []
    });
  } else if (action === 'PWA_VOLANTEO_SAVE') {
    const incoming = payload.route || payload;
    if (!incoming || !incoming.id) {
      return errResponse(action, reqId, 'VALIDATION_ERROR', 'Falta el ID de ruta de volanteo.');
    }
    db.volanteo = db.volanteo || [];
    const idx = db.volanteo.findIndex((r) => r.id === incoming.id);
    const savedRoute = { ...incoming, syncStatus: 'synced' };
    if (idx >= 0) db.volanteo[idx] = savedRoute;
    else db.volanteo.unshift(savedRoute);
    res = okResponse(action, reqId, {
      route: savedRoute,
      totalRoutes: db.volanteo.length
    });
  } else if (action === 'PWA_EXAM_UPDATE_CONFIG') {
    const allowed = ['fecha', 'evento', 'sede', 'tarifaExamen', 'tarifaPassaporto', 'estado', 'gruppiOrari', 'scadenzaIscrizioni', 'notePubbliche'];
    for (const k of allowed) {
      if (payload[k] !== undefined) {
        db.examen.evento[k] = k === 'tarifaExamen' || k === 'tarifaPassaporto' ? Number(payload[k] || 0) : String(payload[k]);
      }
    }
    const tEx = Number(db.examen.evento.tarifaExamen ?? 50);
    const tPass = Number(db.examen.evento.tarifaPassaporto ?? 30);
    for (const c of db.examen.candidatos) {
      c.total = tEx + (c.passaporto === 'SÍ' ? tPass : 0);
    }
    res = okResponse(action, reqId, {
      evento: { ...db.examen.evento },
      totales: computeExamenTotales(db.examen)
    });
  } else if (action === 'PWA_EXAM_CLOSE_AND_PROMOTE') {
    if (payload.confirm !== true) {
      return errResponse(action, reqId, 'VALIDATION_ERROR', 'Confirmación explícita requerida para cerrar el examen.');
    }
    if (String(db.examen.evento.estado || '').toLowerCase().includes('cerrad')) {
      return errResponse(action, reqId, 'CONFLICT', 'El examen ya se encuentra Cerrado.');
    }
    const promotedList = [];
    const stockUpdated = [];
    for (const cand of db.examen.candidatos) {
      if (cand.aprobado !== 'SÍ') continue;
      const stu = db.students.find((s) => s.id === cand.idAlumno);
      const prev = stu ? stu.grado : cand.gradoActual;
      if (stu) stu.grado = cand.gradoAspira;
      promotedList.push({
        idAlumno: cand.idAlumno,
        alumno: cand.alumno,
        fromGrado: prev,
        toGrado: cand.gradoAspira
      });
      const colorToken = String(cand.gradoAspira || '').match(/\(([^)]+)\)/)?.[1]?.split('/')[0]?.trim().toLowerCase() || '';
      if (colorToken) {
        const beltItem = db.stock.find(
          (it) => String(it.categoria || '').toLowerCase() === 'cinture' &&
            String(it.articulo || '').toLowerCase().includes(colorToken) &&
            Number(it.disponible || 0) > 0
        );
        if (beltItem) {
          beltItem.disponible = Math.max(0, Number(beltItem.disponible) - 1);
          stockUpdated.push(beltItem.articulo);
        }
      }
    }
    db.examen.evento.estado = 'Cerrado ✅';
    res = okResponse(action, reqId, {
      promotedCount: promotedList.length,
      promotedList,
      stockUpdated,
      evento: { ...db.examen.evento },
      totales: computeExamenTotales(db.examen)
    });
  } else if (action === 'PWA_GET_VOLANTEO_ANALYTICS') {
    const windowDays = Math.max(1, Math.min(90, Number(payload.windowDays || 14)));
    const rList = db.volanteo || [];
    const tList = db.pendingTrials || [];
    const parseMs = (raw) => {
      const m = String(raw || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
      return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
    };
    const normSede = (raw) => {
      const s = String(raw || '').toLowerCase();
      if (s.includes('panta')) return 'Panta Sport';
      if (s.includes('gold')) return 'Gold Star Gym';
      if (s.includes('paso')) return "Paso Pa'Lante";
      return 'Eventos / Otras';
    };
    const clsTrial = (st) => {
      const s = String(st || '').toLowerCase();
      if (s.includes('iscritt')) return 'iscritto';
      if (s.includes('provat')) return 'provato';
      return 'prenotata';
    };

    const baseSedes = ["Paso Pa'Lante", 'Panta Sport', 'Gold Star Gym'];
    const sedeMap = new Map(
      baseSedes.map((sede) => [sede, { sede, routes: 0, volantes: 0, afiches: 0, trials: 0, provati: 0, iscritti: 0 }])
    );
    const getBucket = (sede) => {
      if (!sedeMap.has(sede)) sedeMap.set(sede, { sede, routes: 0, volantes: 0, afiches: 0, trials: 0, provati: 0, iscritti: 0 });
      return sedeMap.get(sede);
    };

    let totalVolantes = 0;
    let totalAfiches = 0;
    let totalKm = 0;
    for (const r of rList) {
      totalVolantes += Number(r.volantes || 0);
      totalAfiches += Number(r.afiches || 0);
      totalKm += Number(r.distanciaKm || 0);
      const key = r.tipoObjetivo === 'evento' || r.objetivo === 'Todas las sedes' ? 'Eventos / Otras' : normSede(r.objetivo);
      const b = getBucket(key);
      b.routes += 1;
      b.volantes += Number(r.volantes || 0);
      b.afiches += Number(r.afiches || 0);
    }

    let prenotate = 0;
    let provati = 0;
    let iscritti = 0;
    for (const t of tList) {
      const c = clsTrial(t.stato);
      if (c === 'iscritto') iscritti += 1;
      else if (c === 'provato') provati += 1;
      else prenotate += 1;
      const b = getBucket(normSede(t.sedeScelta));
      b.trials += 1;
      if (c === 'provato') b.provati += 1;
      if (c === 'iscritto') b.iscritti += 1;
    }

    const totalTrials = tList.length;
    const dayMs = 86400000;
    const routeImpact = [...rList]
      .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')))
      .slice(0, 10)
      .map((r) => {
        const rMs = parseMs(r.fecha || r.inicio);
        const isGlobal = r.tipoObjetivo === 'evento' || r.objetivo === 'Todas las sedes';
        const rSede = normSede(r.objetivo);
        let trialsInWindow = 0;
        let iscrittiInWindow = 0;
        if (rMs !== null) {
          const endMs = rMs + windowDays * dayMs;
          for (const t of tList) {
            const tMs = parseMs(t.timestamp);
            if (tMs === null || tMs < rMs || tMs > endMs) continue;
            if (!isGlobal && normSede(t.sedeScelta) !== rSede) continue;
            trialsInWindow += 1;
            if (clsTrial(t.stato) === 'iscritto') iscrittiInWindow += 1;
          }
        }
        return {
          id: r.id,
          fecha: r.fecha,
          objetivo: r.objetivo,
          zona: r.zona || '',
          volantes: Number(r.volantes || 0),
          afiches: Number(r.afiches || 0),
          trialsInWindow,
          iscrittiInWindow
        };
      });

    res = okResponse(action, reqId, {
      windowDays,
      summary: {
        totalRoutes: rList.length,
        totalVolantes,
        totalAfiches,
        totalKm: Math.round(totalKm * 100) / 100,
        totalTrials,
        prenotate,
        provati,
        iscritti,
        volantesPorPrueba: totalTrials > 0 ? Math.round((totalVolantes / totalTrials) * 10) / 10 : null,
        conversionPct: totalTrials > 0 ? Math.round((iscritti / totalTrials) * 100) : 0
      },
      bySede: [...sedeMap.values()].filter((s) => baseSedes.includes(s.sede) || s.routes > 0 || s.trials > 0),
      routeImpact,
      updatedAt: nowFormattedIt()
    });
  } else if (action === 'PWA_GET_DRIVE_PDF') {
    const docKey = String(payload?.docKey || '').trim();
    const docsMeta = {
      lettera_medico: {
        name: 'Lettera_Medico_Curante_CHS_Demo.pdf',
        title: 'CHUL HAK SAN - Lettera Medico Curante (Demo)'
      },
      lettera_famiglie: {
        name: 'Lettera_Famiglie_CHS_Demo.pdf',
        title: 'CHUL HAK SAN - Lettera Famiglie (Demo)'
      }
    };
    const meta = docsMeta[docKey];
    if (!meta) {
      return errResponse(action, reqId, 'VALIDATION_ERROR', `docKey no válido: ${docKey || 'vacío'}`);
    }
    const safeTitle = meta.title.replace(/[()\\]/g, '');
    const pdfRaw = [
      '%PDF-1.4',
      '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
      '2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj',
      '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj',
      `4 0 obj<</Length ${safeTitle.length + 34}>>stream\nBT /F1 14 Tf 50 760 Td (${safeTitle}) Tj ET\nendstream endobj`,
      '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj',
      'xref\n0 6\n0000000000 65535 f ',
      'trailer<</Size 6/Root 1 0 R>>\nstartxref\n0\n%%EOF'
    ].join('\n');
    res = okResponse(action, reqId, {
      docKey,
      name: meta.name,
      mimeType: 'application/pdf',
      sizeBytes: pdfRaw.length,
      base64: btoa(pdfRaw)
    });
  } else if (action === 'PWA_GET_ASD_BANK_INFO') {
    res = okResponse(action, reqId, {
      intestatario: 'TAEKWONDO ITALIA A.S.D. (DEMO)',
      iban: 'IT00X0000000000000000000000',
      banca: 'Banca Demo MPS',
      bic: 'DEMOBICXXXX',
      codiceFiscale: '00000000000',
      sedeLegale: 'Via Demo 1, 52100 Arezzo (AR)',
      uisp: 'L000000',
      rasd: '00000000',
      safeguardingName: 'Responsabile Demo',
      safeguardingEmail: 'safeguarding.demo@example.org'
    });
  } else if (action === 'PWA_GET_INTERNACIONAL') {
    res = okResponse(action, reqId, scopeDemoInternacional(db.internacional));
  } else if (action === 'PWA_INT_ADD_ARG_MOVEMENT') {
    const intl = db.internacional;
    const sessProfile = getSession()?.profile;
    const canSeePablo = sessProfile?.features?.internacionalFullArg !== false;
    const rawBen = String(payload?.beneficiario || '').toLowerCase();
    if (!canSeePablo && (rawBen === 'pablo' || /pablo|ital/i.test(rawBen))) {
      return errResponse(action, reqId, 'FORBIDDEN', 'Solo puede registrar movimientos sobre su propio saldo ARS.');
    }
    const isTomas = !canSeePablo || rawBen === 'tomas';
    const aFavor = Math.max(0, Number(payload?.montoAFavor || 0));
    const pagado = Math.max(0, Number(payload?.montoPagado || 0));
    const nextRow = (intl.movimientosArg.reduce((mx, m) => Math.max(mx, Number(m.row || 0)), 5)) + 1;
    const mov = {
      row: nextRow,
      fecha: String(payload?.fecha || '').trim() || nowFormattedIt().split(' ')[0],
      beneficiario: isTomas ? 'Sabonim Tomás Martini (España)' : 'Sabonim Pablo (Italia)',
      concepto: String(payload?.concepto || 'Movimiento ARS').trim(),
      aFavor,
      pagado,
      saldo: aFavor - pagado,
      estado: String(payload?.estado || (pagado > 0 && aFavor === 0 ? 'Cobrado' : 'Pendiente')),
      notas: String(payload?.notas || '').trim()
    };
    intl.movimientosArg.unshift(mov);
    const target = isTomas ? intl.saldoTomas : intl.saldoPablo;
    target.devengado += aFavor;
    target.pagado += pagado;
    target.pendiente = target.devengado - target.pagado;
    intl.updatedAt = nowFormattedIt();
    res = okResponse(action, reqId, {
      message: 'Movimiento ARS registrado en demo.',
      row: nextRow,
      saldoPendiente: target.pendiente,
      internacional: scopeDemoInternacional(intl)
    });
  } else if (action === 'PWA_INT_ADD_PEDIDO_EU') {
    const intl = db.internacional;
    const total = Math.max(0, Number(payload?.total || 0));
    const pagado = Math.max(0, Number(payload?.pagado || 0));
    const saldo = Math.round((total - pagado) * 100) / 100;
    const proveedor = String(payload?.proveedor || 'Proveedor Europeo').trim();
    const rawResp = String(payload?.responsable || '').toLowerCase();
    const responsableLabel =
      rawResp === 'tomas'
        ? 'Sabonim Tomás Martini'
        : rawResp === 'emanuel'
          ? 'Sabomnim Emanuel Fernández'
          : 'Sabonim Pablo Gil';
    const nextRow = (intl.pedidosEuropa.reduce((mx, p) => Math.max(mx, Number(p.row || 0)), 6)) + 1;
    const pedido = {
      row: nextRow,
      fecha: String(payload?.fecha || '').trim() || nowFormattedIt().split(' ')[0],
      responsable: responsableLabel,
      proveedor,
      categoria: String(payload?.categoria || 'Otros').trim(),
      detalle: String(payload?.detalle || '').trim(),
      estado: String(payload?.estado || 'Pedido').trim(),
      total,
      pagado,
      saldo,
      notas: String(payload?.notas || '').trim()
    };
    intl.pedidosEuropa.unshift(pedido);
    const bucket = /emanuel/i.test(proveedor)
      ? intl.eurEmanuel
      : /cruce/i.test(proveedor)
        ? intl.eurCruces
        : intl.eurProveedor;
    bucket.total = Math.round((bucket.total + total) * 100) / 100;
    bucket.pagado = Math.round((bucket.pagado + pagado) * 100) / 100;
    bucket.saldo = Math.round((bucket.total - bucket.pagado) * 100) / 100;
    intl.updatedAt = nowFormattedIt();
    res = okResponse(action, reqId, {
      message: 'Pedido EUR registrado en demo.',
      row: nextRow,
      internacional: scopeDemoInternacional(intl)
    });
  } else if (action === 'PWA_INT_UPDATE_STOCK_EU') {
    const intl = db.internacional;
    const rowNum = Number(payload?.row || 0);
    const existing = rowNum > 0 ? intl.stockLibre.find((s) => Number(s.row) === rowNum) : null;
    if (existing) {
      if (payload?.setAbsolute !== null && payload?.setAbsolute !== undefined) {
        existing.cantidad = Math.max(0, Number(payload.setAbsolute || 0));
      } else {
        existing.cantidad = Math.max(0, Number(existing.cantidad || 0) + Number(payload?.delta || 0));
      }
      if (payload?.notas !== undefined && String(payload.notas).trim()) {
        existing.notas = String(payload.notas).trim();
      }
    } else {
      const nextRow = (intl.stockLibre.reduce((mx, s) => Math.max(mx, Number(s.row || 0)), 2)) + 1;
      const qty =
        payload?.setAbsolute !== null && payload?.setAbsolute !== undefined
          ? Math.max(0, Number(payload.setAbsolute || 0))
          : Math.max(0, Number(payload?.delta || 0));
      intl.stockLibre.unshift({
        row: nextRow,
        pais: String(payload?.pais || 'Italia - Arezzo'),
        categoria: String(payload?.categoria || 'Dobok'),
        item: String(payload?.item || 'Nuevo ítem'),
        talle: String(payload?.talle || ''),
        cantidad: qty,
        origen: String(payload?.origen || ''),
        notas: String(payload?.notas || '')
      });
    }
    intl.updatedAt = nowFormattedIt();
    res = okResponse(action, reqId, {
      message: 'Stock libre Europa actualizado en demo.',
      internacional: scopeDemoInternacional(intl)
    });
  } else if (action === 'PWA_BILLING_CREATE_CHECKOUT' || action === 'PWA_BILLING_CREATE_PORTAL') {
    // Modo Demo: simula la pasarela volviendo directo a la App como si Stripe hubiera confirmado.
    let base = './';
    try {
      const u = new URL(String(payload?.returnUrl || ''));
      base = `${u.origin}${u.pathname}`;
    } catch (_) {}
    const query =
      action === 'PWA_BILLING_CREATE_CHECKOUT'
        ? `billing=success&session_id=cs_demo_${Date.now().toString(36)}`
        : 'billing=portal_return';
    res = okResponse(action, reqId, { url: `${base}?${query}`, trialDays: action === 'PWA_BILLING_CREATE_CHECKOUT' ? 30 : undefined, demo: true });
  } else if (action === 'PWA_BILLING_SYNC_SESSION' || action === 'PWA_GET_PROFILE') {
    const sess = getSession();
    const baseProfile = sess && sess.profile && typeof sess.profile === 'object' ? sess.profile : null;
    const paidUntil = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const demoSub = {
      status: 'active',
      label: 'Mes gratis activo',
      source: 'stripe',
      billingExempt: false,
      planCode: 'red_chs_1117',
      paidUntil,
      daysLeft: 30,
      isGrace: false,
      isWriteBlocked: false,
      priceEur: 11.17,
      priceLabel: '11,17 €/mes',
      trialEligible: false,
      hasStripeCustomer: true,
      hasStripeSubscription: true,
      stripeStatus: 'trialing',
      cancelAtPeriodEnd: false,
      stripeEnabled: true
    };
    const profile = baseProfile
      ? { ...baseProfile, subscription: action === 'PWA_BILLING_SYNC_SESSION' ? { ...(baseProfile.subscription || {}), ...demoSub } : baseProfile.subscription }
      : null;
    res = okResponse(action, reqId, { profile, ...(action === 'PWA_BILLING_SYNC_SESSION' ? { subscription: demoSub } : {}) });
  } else if (action === 'PWA_GET_PAYMENT_PLANS') {
    if (!db.paymentPlans) {
      db.paymentPlans = {
        enabledPacks: true,
        enabledAbonos: true,
        enabledFamilyDiscount: true,
        enabledMatricula: true,
        matriculaTitle: 'Matrícula / Inscripción anual',
        matriculaAmount: 30,
        matriculaNote: 'Incluida en todos los Packs Iniciales · Renovación anual',
        dobokPrice: 58,
        paymentMethodsText: 'Efectivo en el Dojang · Transferencia / Bizum',
        footerNote: '',
        packs: [
          { codigo: 'PACK_BASE', active: true, nombre: 'Pack Base', badge: '', featured: false, promo: false, meses: 1, incluyeDobok: false, precioInd: 88, precioFam2: 83, precioFam3: 78, descripcion: '1° mes de clases + Matrícula / Inscripción anual (sin Dobok).' },
          { codigo: 'PACK_INTERMEDIO', active: true, nombre: 'Pack Intermedio (con Dobok)', badge: '⭐ Más elegido · 1° Mes al 50%', featured: true, promo: false, meses: 1, incluyeDobok: true, precioInd: 113, precioFam2: 103, precioFam3: 93, descripcion: 'Dobok Oficial ITFU + Cinturón + 1° mes al 50% + Matrícula / Inscripción anual.' },
          { codigo: 'PACK_TRIMESTRAL', active: true, nombre: 'Pack Trimestral (con Dobok)', badge: '🔥 1° Mes GRATIS', featured: false, promo: true, meses: 3, incluyeDobok: true, precioInd: 197, precioFam2: 182, precioFam3: 167, descripcion: '3 meses de clases (1° mes gratis) + Dobok Oficial ITFU + Cinturón + Matrícula / Inscripción anual.' }
        ],
        abonos: [
          { codigo: 'MENSUAL', active: true, nombre: 'Mensual', subtitulo: '1 mes', badge: '', featured: false, meses: 1, precioInd: 50, precioFam2: 45, precioFam3: 40 },
          { codigo: 'TRIMESTRAL', active: true, nombre: 'Trimestral', subtitulo: '3 meses', badge: '⭐ Más elegido', featured: true, meses: 3, precioInd: 135, precioFam2: 120, precioFam3: 105 },
          { codigo: 'SEMESTRAL', active: true, nombre: 'Semestral', subtitulo: '6 meses', badge: '', featured: false, meses: 6, precioInd: 240, precioFam2: 210, precioFam3: 180 }
        ]
      };
    }
    res = okResponse(action, reqId, {
      plans: db.paymentPlans,
      planesActivos: db.planesActivos,
      currency: 'EUR',
      currencySymbol: '€',
      publicSlug: 'demo'
    });
  } else if (action === 'PWA_SAVE_PAYMENT_PLANS') {
    const incoming = payload?.plans && typeof payload.plans === 'object' ? payload.plans : payload;
    db.paymentPlans = incoming;
    const nextPlanes = [];
    if (incoming?.enabledAbonos !== false) {
      for (const a of incoming?.abonos || []) {
        if (!a?.active) continue;
        nextPlanes.push({
          codigo: a.codigo,
          nombre: a.nombre,
          nombreIt: a.nombre,
          tipo: 'Abono',
          meses: Number(a.meses || 1),
          precioInd: Number(a.precioInd || 0),
          precioFam2: Number(a.precioFam2 || a.precioInd || 0),
          precioFam3: Number(a.precioFam3 || a.precioFam2 || a.precioInd || 0),
          incluyeDobok: false
        });
      }
    }
    if (incoming?.enabledPacks) {
      for (const p of incoming?.packs || []) {
        if (!p?.active) continue;
        nextPlanes.push({
          codigo: p.codigo,
          nombre: p.nombre,
          nombreIt: p.nombre,
          tipo: 'Pack Inicial',
          meses: Number(p.meses || 1),
          precioInd: Number(p.precioInd || 0),
          precioFam2: Number(p.precioFam2 || p.precioInd || 0),
          precioFam3: Number(p.precioFam3 || p.precioFam2 || p.precioInd || 0),
          incluyeDobok: Boolean(p.incluyeDobok),
          parteDobok: Boolean(p.incluyeDobok) ? Number(incoming?.dobokPrice || 58) : 0
        });
      }
    }
    if (nextPlanes.length) db.planesActivos = nextPlanes;
    res = okResponse(action, reqId, {
      plans: db.paymentPlans,
      planesActivos: db.planesActivos,
      cuotaDefault: Number((incoming?.abonos || []).find((a) => a.codigo === 'MENSUAL')?.precioInd || 50)
    });
  } else {
    return errResponse(action, reqId, 'UNKNOWN_ACTION', `Acción no soportada: ${action}`);
  }

  if (writeActions.has(action) && reqId) {
    db.processedReqs[reqId] = res;
    const keys = Object.keys(db.processedReqs);
    if (keys.length > 100) {
      delete db.processedReqs[keys[0]];
    }
  }

  saveDb(db);
  return res;
}
