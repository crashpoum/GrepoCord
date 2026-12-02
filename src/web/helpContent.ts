/**
 * Copy for the in-app Help tab (EN + GR). Kept here so the UI and tests share one source,
 * and so we can guarantee the text never names a particular third-party client.
 */
export type HelpLang = 'en' | 'el';

export interface HelpCmd {
  en: string;
  el: string;
  enDesc: string;
  elDesc: string;
  subs?: { en: string; el: string; enDesc: string; elDesc: string }[];
}

export const HELP_COMMANDS: HelpCmd[] = [
  { en: 'help', el: 'βοήθεια', enDesc: 'Show what this bot can do', elDesc: 'Τι μπορεί να κάνει το bot' },
  { en: 'setup', el: 'ρυθμίσεις', enDesc: 'Server settings (admins)', elDesc: 'Ρυθμίσεις server (διαχειριστές)',
    subs: [
      { en: 'world', el: 'κόσμος', enDesc: 'Set the default world', elDesc: 'Ορισμός προεπιλεγμένου κόσμου' },
      { en: 'language', el: 'γλώσσα', enDesc: 'Bot language for this server', elDesc: 'Γλώσσα του bot για τον server' },
      { en: 'show', el: 'εμφάνιση', enDesc: 'Show current settings', elDesc: 'Εμφάνιση ρυθμίσεων' },
    ] },
  { en: 'player', el: 'παίκτης', enDesc: 'Player stats and history chart', elDesc: 'Στατιστικά και γράφημα παίκτη' },
  { en: 'alliance', el: 'συμμαχία', enDesc: 'Alliance stats and history chart', elDesc: 'Στατιστικά και γράφημα συμμαχίας' },
  { en: 'radar', el: 'ραντάρ', enDesc: 'Find inactive players and ghost towns', elDesc: 'Εύρεση ανενεργών παικτών και πόλεων-φαντασμάτων',
    subs: [
      { en: 'inactive', el: 'ανενεργοί', enDesc: 'Players with no growth or battle-point change for N hours', elDesc: 'Παίκτες χωρίς ανάπτυξη/πόντους μάχης για Ν ώρες' },
      { en: 'ghosts', el: 'φαντάσματα', enDesc: 'Ghost towns (no owner)', elDesc: 'Πόλεις-φαντάσματα (χωρίς ιδιοκτήτη)' },
      { en: 'soft', el: 'μαλακοί', enDesc: 'Soft targets near your towns or alliance', elDesc: 'Μαλακοί στόχοι κοντά στις πόλεις ή τη συμμαχία σου' },
    ] },
  { en: 'quitrisk', el: 'κίνδυνος_αποχώρησης', enDesc: 'Who is likely to quit or go inactive (public trends)', elDesc: 'Ποιος μάλλον θα σταματήσει ή θα γίνει ανενεργός (δημόσιες τάσεις)' },
  { en: 'feed', el: 'ροή', enDesc: 'Automatic feeds (admins)', elDesc: 'Αυτόματες ροές (διαχειριστές)' },
  { en: 'verify', el: 'επαλήθευση', enDesc: 'Link your Discord account to your in-game player with a town-name code', elDesc: 'Σύνδεση του Discord σου με τον παίκτη σου με κωδικό στο όνομα πόλης',
    subs: [
      { en: 'start', el: 'έναρξη', enDesc: 'Get a code to put in one of your town names', elDesc: 'Πάρε κωδικό για να τον βάλεις σε όνομα πόλης' },
      { en: 'check', el: 'έλεγχος', enDesc: 'Check your code now', elDesc: 'Έλεγξε τον κωδικό τώρα' },
      { en: 'status', el: 'κατάσταση', enDesc: 'Show your link', elDesc: 'Δείξε τη σύνδεσή σου' },
      { en: 'unlink', el: 'αποσύνδεση', enDesc: 'Remove your link', elDesc: 'Αφαίρεσε τη σύνδεση' },
    ] },
  { en: 'roles', el: 'ρόλοι', enDesc: 'Automatic roles from in-game alliance (admins)', elDesc: 'Αυτόματοι ρόλοι από συμμαχία (διαχειριστές)' },
  { en: 'top', el: 'κορυφαίοι', enDesc: 'Rankings and daily or hourly scoreboards', elDesc: 'Κατατάξεις και ημερήσιοι/ωριαίοι πίνακες' },
  { en: 'wars', el: 'πόλεμοι', enDesc: 'Who an alliance took towns from and lost towns to', elDesc: 'Από ποιους πήρε και σε ποιους έχασε πόλεις μια συμμαχία' },
  { en: 'changes', el: 'αλλαγές', enDesc: 'Alliance join/leave history', elDesc: 'Ιστορικό εισόδων/αποχωρήσεων συμμαχιών' },
  { en: 'conquests', el: 'κατακτήσεις', enDesc: 'Conquest history', elDesc: 'Ιστορικό κατακτήσεων' },
  { en: 'town', el: 'πόλη', enDesc: 'Search towns, see details and a local radar', elDesc: 'Αναζήτηση πόλεων, στοιχεία και τοπικό ραντάρ' },
  { en: 'intel', el: 'πληροφορίες', enDesc: 'Indexed towns and troops from this server’s GrepoData City Indexer', elDesc: 'Ευρετήρια πόλεων και στρατευμάτων από τον City Indexer του GrepoData σε αυτόν τον server' },
  { en: 'grepodata', el: 'grepodata', enDesc: 'GrepoData account for intel (admins, private replies)', elDesc: 'Λογαριασμός GrepoData για πληροφορίες (διαχειριστές, ιδιωτικές απαντήσεις)' },
  { en: 'warroom', el: 'αίθουσα_πολέμου', enDesc: 'Auto-updating war-room board (admins)', elDesc: 'Πίνακας πολέμου που ενημερώνεται μόνος του (διαχειριστές)' },
  { en: 'alerts', el: 'ειδοποιήσεις', enDesc: 'DM alerts when enemies act near your towns', elDesc: 'DM όταν εχθροί δρουν κοντά στις πόλεις σου' },
  { en: 'op', el: 'επιχείρηση', enDesc: 'Plan a timed op: everyone gets their own send time', elDesc: 'Σχεδίαση συγχρονισμένης επίθεσης: ο καθένας παίρνει τη δική του ώρα αποστολής' },
  { en: 'report', el: 'αναφορά', enDesc: 'Parse and store battle or spy reports, then search them by town', elDesc: 'Ανάλυση και αποθήκευση αναφορών μάχης/κατασκοπείας, αναζήτηση ανά πόλη' },
  { en: 'newspaper', el: 'εφημερίδα', enDesc: 'Weekly world newspaper (admins)', elDesc: 'Εβδομαδιαία εφημερίδα του κόσμου (διαχειριστές)' },
  { en: 'live', el: 'ζωντανά', enDesc: 'Live window: shared commands and latest intel (Activity or browser)', elDesc: 'Ζωντανό παράθυρο: κοινές εντολές και πρόσφατες πληροφορίες (Activity ή browser)' },
  { en: 'map', el: 'χάρτης', enDesc: 'Interactive world map with a conquest timeline (Activity or browser)', elDesc: 'Διαδραστικός χάρτης κόσμου με χρονολόγιο κατακτήσεων (Activity ή browser)' },
  { en: 'sync', el: 'συγχρονισμός', enDesc: 'Key so a compatible client userscript can push your data to this server', elDesc: 'Κλειδί ώστε ένα συμβατό userscript πελάτη να στέλνει τα δεδομένα σου σε αυτόν τον server',
    subs: [
      { en: 'link', el: 'σύνδεση', enDesc: 'Get a private sync key, or replace your existing key', elDesc: 'Πάρε ιδιωτικό κλειδί, ή αντικατέστησε το υπάρχον' },
      { en: 'unlink', el: 'αποσύνδεση', enDesc: 'Delete your key and all synced data from this server', elDesc: 'Διέγραψε το κλειδί και όλα τα συγχρονισμένα δεδομένα' },
    ] },
  { en: 'iam', el: 'είμαι', enDesc: 'Link your Discord to your in-game player (a captain or admin confirms)', elDesc: 'Σύνδεσε το Discord σου με τον παίκτη σου (επιβεβαιώνει λοχαγός ή διαχειριστής)' },
  { en: 'activity', el: 'δραστηριότητα', enDesc: 'When a player is usually active (24-hour clock)', elDesc: 'Πότε είναι συνήθως ενεργός ένας παίκτης (ρολόι 24 ωρών)' },
  { en: 'admin', el: 'διαχείριση', enDesc: 'Open the admin panel (bot admins and captains)', elDesc: 'Άνοιγμα του πίνακα διαχείρισης (διαχειριστές του bot και λοχαγοί)' },
  { en: 'ask', el: 'ρώτα', enDesc: 'Ask the bot in plain language (private answer)', elDesc: 'Ρώτα το bot σε απλή γλώσσα (ιδιωτική απάντηση)',
    subs: [
      { en: 'map', el: 'χάρτης', enDesc: 'Find towns on the map from a question; the bot searches its own world data', elDesc: 'Βρες πόλεις στον χάρτη με μια ερώτηση· το bot ψάχνει στα δικά του δεδομένα κόσμου' },
      { en: 'help', el: 'βοήθεια', enDesc: 'How-to and server rules, answered only from the help and rules text', elDesc: 'Οδηγίες και κανόνες του server, μόνο από το κείμενο βοήθειας και κανόνων' },
    ] },
];

export const HELP_CONTEXT_MENU: HelpCmd = {
  en: 'Parse report', el: 'Ανάλυση αναφοράς',
  enDesc: 'Right-click a message to parse a pasted or attached battle report',
  elDesc: 'Δεξί κλικ σε μήνυμα για ανάλυση επικολλημένης ή συνημμένης αναφοράς μάχης',
};

export interface HelpBlock { title: string; body: string }

export function helpGuide(lang: HelpLang): HelpBlock[] {
  if (lang === 'el') return [
    { title: 'Καρτέλες', body: 'Το Ζωντανά δείχνει τις κοινές εντολές που κινούνται τώρα. Ο Χάρτης είναι ο κόσμος με πόλεις, κατακτήσεις και εργαλεία. Τα Στρατεύματα, οι Ειδοποιήσεις και οι Επιχειρήσεις δείχνουν δεδομένα που μοιράζονται τα μέλη με ένα συμβατό userscript πελάτη. Οι Ομάδες κρατούν ιδιωτικές μεμονωμένες επιχειρήσεις και μεγαλύτερες εκστρατείες: μέλη με ρόλους, στόχους και πίνακα προσγειώσεων ανά στόχο. Το Μίνι είναι η ίδια ζωντανή εικόνα για το κινητό. Η Βοήθεια είναι αυτός ο οδηγός. Η Διαχείριση είναι μόνο για διαχειριστές του bot και λοχαγούς.' },
    { title: 'Εργαλεία χάρτη', body: 'Μπορείς να σχεδιάσεις πάνω στον χάρτη, να μετρήσεις χρόνο διαδρομής με τον χάρακα, να δεις δακτυλίους εμβέλειας επίθεσης, θερμικό χάρτη και βέλη ζωντανών κινήσεων, να καρφιτσώσεις κοινές σημειώσεις, και να ανανεώσεις χειροκίνητα τα ζωντανά δεδομένα. Ποιος βλέπει κάθε καρτέλα ή εργαλείο το ορίζει ο διαχειριστής στον πίνακα Πρόσβασης.' },
    { title: 'Νησιά, δείκτες και εξαγωγή', body: 'Οι πόλεις ενός νησιού απλώνονται καθαρά γύρω του (όχι στις πραγματικές θέσεις των κουκιών του παιχνιδιού), με χρώμα συμμαχίας ή παίκτη και δακτύλιο στις δικές σου και στις σύμμαχες. Τα ονόματα φαίνονται όταν ζουμάρεις κοντά. Πέρασε το ποντίκι ή πάτα ένα νησί για τη λίστα πόλεων (παίκτης, συμμαχία, πόντοι) και άνοιξε το γνωστό πλαίσιο πόλης από μια γραμμή. Η κοντινή όψη δείχνει και τις ελεύθερες θέσεις, αν προκύπτουν, χωρίς αγροτικά χωριά. Οι καρφιτσωμένοι δείκτες με σημείωση είναι κοινοί, προαιρετικά συνδεδεμένοι με μια επιχείρηση, και η δημιουργία, επεξεργασία και διαγραφή ακολουθούν τους κανόνες σχεδίασης. Μπορείς να κατεβάσεις την τρέχουσα όψη, μαζί με σχέδια και δείκτες, ως PNG.' },
    { title: 'Ποιος βλέπει τι', body: 'Οι διαχειριστές και ο ιδιοκτήτης τα βλέπουν όλα. Οι λοχαγοί, τα μέλη, οι ασύνδετοι και οι ανεπιβεβαίωτοι φαίνονται ως στήλες στον πίνακα, μαζί με τους ρόλους του Discord. Ένας τσεκαρισμένος ρόλος αρκεί από μόνος του.' },
    { title: 'Ομάδες επιχείρησης', body: 'Η καρτέλα Ομάδες ελέγχεται από τον πίνακα Πρόσβασης, και κάθε ομάδα φαίνεται μόνο στα μέλη της, στους διαχειριστές του bot, στον ιδιοκτήτη και στους λοχαγούς που μπορούν να δημιουργούν ομάδες. Για νέα ομάδα χρειάζεσαι δικαιώματα διαχειριστή ή το δικαίωμα λοχαγού «δημιουργία ομάδων επιχείρησης»· ένας λοχαγός διαχειρίζεται μόνο τις ομάδες που έφτιαξε, ενώ οι διαχειριστές και ο ιδιοκτήτης όλες. Υπάρχουν δύο είδη. Η μεμονωμένη επιχείρηση έχει όνομα, ώρα ή παράθυρο προσγείωσης, ώρα λήξης, στόχους που βρίσκεις με όνομα πόλης, παίκτη ή id (η περιοχή χάρτη είναι προαιρετική), και μέλη συνδεδεμένα με τους παίκτες τους, το καθένα με προαιρετικό ρόλο (επίθεση ξηράς, άμυνα ξηράς, μικτό, επίθεση πλοίων, άμυνα πλοίων, ιπτάμενα, ή δικό σου). Ο πίνακάς της έχει μία κάρτα ανά στόχο με τις προσγειώσεις με τη σειρά και αντίστροφες μετρήσεις, από τις ζωντανές εντολές του GrepoData που έστειλε ο συνδεδεμένος παίκτης ενός μέλους σε εκείνη την πόλη και από τις επιχειρήσεις των μελών μέσω συγχρονισμού πελάτη· επισημαίνει κατάληψη πριν τον καθαρισμό, προσγειώσεις πιο κοντά από το όριο κενού, υποστήριξη μετά την επίθεση και προσγειώσεις έξω από το παράθυρο. Η λίστα μελών δείχνει ρόλο, αποστολές ως τώρα και «καμία δραστηριότητα ακόμα». Η εκστρατεία έχει προαιρετική λήξη, νησιά, πόλεις ή περιοχή εστίασης, μέλη με ρόλους, τον ίδιο πίνακα δραστηριότητας για την περιοχή της και μετρητή πόλεων που πάρθηκαν/χάθηκαν από τα δημόσια δεδομένα κατακτήσεων· μέσα σε μια εκστρατεία μπορείς να φτιάξεις επιχειρήσεις, που εμφανίζονται κάτω από αυτήν. Ομάδες χωρίς λήξη δεν λήγουν ποτέ· οι άλλες λήγουν στην ώρα τους ή παρατείνονται / κλείνουν νωρίτερα. Οι κλειστές μένουν ως αρχείο μόνο για ανάγνωση με τη σύνοψή τους (στόχοι που πάρθηκαν ή χάθηκαν, αποστολές ανά μέλος, αξιόλογες συγκρούσεις) και σβήνονται μετά τις ημέρες που ορίζει ο διαχειριστής. Οι ειδοποιήσεις της ομάδας μένουν στην καρτέλα και δεν στέλνονται στο Discord. Στον Χάρτη, το «Δείξε το επίπεδο της ομάδας μου» δείχνει τους δείκτες και τα σχέδια της ομάδας σε όσους βλέπουν την ομάδα.' },
    { title: 'Μηνύματα παρακολούθησης', body: 'Στον πίνακα διαχείρισης, στην ενότητα Παρακολούθηση, κάθε μήνυμα έχει δικό του κανάλι και ενημερώνεται μόνο του. Κατακτήσεις & εξεγέρσεις: 🟢 πήραμε πόλη από κάποιον εκτός της πλευράς μας, 🟠 πόλη άλλαξε χέρια μέσα στη συμμαχία μας ή στα σύμφωνά μας, 🔴 χάσαμε πόλη από κάποιον εκτός της πλευράς μας, 🔵 παίκτης εχθρικής συμμαχίας πήρε πόλη από μέλος της ίδιας συμμαχίας, ⚪ όλα τα υπόλοιπα. «Εμείς» και «εχθροί» είναι οι ίδιες λίστες (δικοί μας, σύμφωνα, εχθροί) που χρωματίζουν τον χάρτη. Η λίστα πόλεων-φαντασμάτων δείχνει κάθε πόλη χωρίς ιδιοκτήτη με πόντους, ωκεανό και συντεταγμένες, πρώτα τις κοντινότερες στις πόλεις μας, και από πότε είναι φάντασμα όταν το bot το είδε να συμβαίνει. Προαιρετικά: ακτίνα σε νησιά και ελάχιστοι πόντοι.' },
    { title: 'Ζωντανά: εχθρικές υποστηρίξεις και ήσυχες ώρες', body: 'Οι υποστηρίξεις από την εχθρική πλευρά, ή από οποιονδήποτε εκτός της πλευράς μας προς εχθρική πόλη, σημειώνονται με μωβ χρώμα και ετικέτα «Εχθρική υποστήριξη» (μωβ βέλη στον χάρτη). Είναι ξεχωριστή κατηγορία: το κουμπί «Εχθρικές υποστηρίξεις» δείχνει πόσες είναι και φιλτράρει μόνο αυτές, και οι Ρυθμίσεις προβολής μπορούν να τις κρύψουν· οι επιλογές υποστήριξης και πλευράς δεν τις κρύβουν. Οι πλευρές έρχονται από τις λίστες δικοί μας/συμμαχίες/εχθροί της διαχείρισης (χωρίς λίστα εχθρών μετράει κάθε υποστήριξη από εκτός της πλευράς μας προς πόλη εκτός της πλευράς μας). Τα Ζωντανά δείχνουν μόνο ό,τι περιέχουν οι κοινές λίστες εντολών των μελών: συνήθως τις δικές μας εντολές και όσες φτάνουν στις πόλεις μας, οπότε εχθρικές υποστηρίξεις ανάμεσα σε εχθρικές πόλεις φαίνονται μόνο όταν τις βλέπει κάποιος που μοιράζεται τις εντολές του. Όταν οι ομάδες κοινοποίησης δεν έχουν ενεργές εντολές, το πάνελ το λέει ήρεμα αντί να δείχνει σφάλμα.' },
    { title: 'Ρώτα το bot (βοηθοί AI)', body: 'Με το /ρώτα χάρτης (ή το κουμπί ✨ Ρώτα στην καρτέλα Χάρτης) βρίσκεις πόλεις με απλά λόγια, π.χ. «πόλεις-φαντάσματα πάνω από 5000 πόντους κοντά στο 450|520» ή «πόλεις που χάσαμε αυτή την εβδομάδα». Το AI μόνο μετατρέπει την ερώτηση σε αναζήτηση· το bot βρίσκει τις πόλεις από τα δικά του δεδομένα κόσμου, οπότε κάθε αριθμός είναι πραγματικός, και τα αποτελέσματα σημειώνονται με ροζ κύκλο στον χάρτη (η απάντηση στο Discord έχει κουμπί «Δείξε στον χάρτη»). Με το /ρώτα βοήθεια (ή το πλαίσιο στην κορυφή αυτής της καρτέλας) ρωτάς πώς γίνεται κάτι ή για τους κανόνες του server: απαντά μόνο από αυτή τη βοήθεια και το κείμενο κανόνων που έγραψε ένας διαχειριστής, και το λέει όταν δεν καλύπτεται. Οι απαντήσεις είναι πάντα ιδιωτικές, υπάρχει μικρή αναμονή ανά άτομο και η γραμμή «Ερωτήσεις» στον πίνακα πρόσβασης ορίζει ποιος μπορεί να ρωτά. Χωρίς κλειδί AI στον server το /ρώτα χάρτης είναι ανενεργό και το /ρώτα βοήθεια δείχνει τις πιο σχετικές ενότητες βοήθειας.' },
  ];
  return [
    { title: 'Tabs', body: 'Live shows the shared commands moving right now. Map is the world with towns, conquests and tools. Troops, Alerts and Ops show data that members share with a compatible client userscript. Teams holds private one-off ops and longer campaigns: members with roles, targets and a landing board per target. Mini is the same live picture for a phone. Help is this guide. Admin is only for bot admins and captains.' },
    { title: 'Map tools', body: 'You can draw on the map, measure travel time with the ruler, show attack-range rings, a heatmap and live movement arrows, drop shared pinned notes, and refresh live data by hand. Who sees each tab or tool is set by the admin in the Access matrix.' },
    { title: 'Islands, pins and export', body: 'Towns on an island are spread neatly around it (not on the game’s real slot positions), coloured by alliance or player, with a ring on your own and allied towns. Names appear when you zoom in and stay hidden when you zoom out. Hover or tap an island for a town list (player, alliance, points); click a row to open the usual town panel. The island close-up also shows free slots when they can be derived, and never farming villages. Shared pinned markers with notes are visible per the Access matrix, can optionally link to an ops item, and follow the same create, edit and delete rules as drawings. You can download the current view, including drawings and markers, as a PNG.' },
    { title: 'Who sees what', body: 'Bot admins and the owner always see everything. Captains, members, unlinked and unconfirmed users are columns in that matrix, together with Discord roles. A ticked role is enough on its own.' },
    { title: 'Operation teams', body: 'The Teams tab is gated by the Access matrix, and each team is visible only to its members, bot admins, the owner, and captains who may create teams. Creating a team needs admin rights or the captain “create operation teams” permission; a captain can manage only the teams they created, admins and the owner manage all. There are two kinds. A one-off op has a name, a landing time or window, an end time, targets found by town name, player or id (a map region is optional), and members linked to their players, each with an optional role label (ground attack, ground defence, mix, ship attack, ship defence, flying, or your own). Its board has one card per target with the landings in order and countdowns, merged from GrepoData live commands sent by a member’s linked player to that town and members’ ops from client sync; it flags a takeover before the clear, landings closer than the gap threshold, a support after an attack and landings outside the window. The member list shows each role, sends so far and “no activity yet”. A campaign has an optional end, focus islands, towns or a region, members with roles, the same activity board for its area and a taken/lost tally from public conquest data; ops can be created inside a campaign and are listed under it. Teams without an end never expire; the others expire at their end time or can be extended or closed early. Closed teams stay as a read-only archive with their summary (targets taken or lost, sends per member, notable conflicts) and are removed after the retention period set in Admin. Team alerts stay in the tab and are not posted to Discord. On the Map tab, “Show my team’s layer” overlays that team’s pins and drawings for people who can see the team.' },
    { title: 'Chat trackers', body: 'In the admin panel, under Trackers, each message has its own channel and edits itself. Conquests & revolts: 🟢 we took a town from someone outside our side, 🟠 a town changed hands inside our alliance or pacts, 🔴 we lost a town to someone outside our side, 🔵 an enemy-alliance player took a town from a member of the same alliance, ⚪ everything else. “Us” and “enemies” are the same ours/pacts/enemies lists that colour the map. The ghost towns list shows every ownerless town with points, ocean and coordinates, nearest to our towns first, and how long it has been a ghost when the bot saw it happen. Optional: a radius in islands and a minimum of points.' },
    { title: 'Live panel: enemy supports and quiet times', body: 'Supports sent by the enemy side, or by anyone outside our side into an enemy town, are marked in purple with an “Enemy support” tag (purple arrows on the map). They are their own category: the “Enemy supports” chip shows how many there are and filters to only those, and View settings can hide them; the support and side toggles do not hide them. Sides come from the ours/pacts/enemies lists in Admin (with no enemy list, any support from outside our side into a town outside our side counts). The live panel only shows what members’ shared command lists contain: usually our own commands and commands landing in our towns, so enemy supports between enemy towns appear only when someone who shares their commands can see them. When the command-share teams have no active commands, the panel says so calmly instead of showing an error.' },
    { title: 'Ask the bot (AI helpers)', body: 'Use /ask map (or the ✨ Ask button in the Map tab) to find towns in plain words, e.g. “ghost towns over 5000 points near 450|520” or “towns we lost this week”. The AI only turns the question into a search; the bot finds the towns from its own world data, so every number is real, and the matches are ringed in pink on the map (the Discord answer has a “Show on map” button). Use /ask help (or the box at the top of this Help tab) for how-to questions and the server rules: it answers only from this help and the rules text an admin wrote, and says so when they don’t cover the question. Answers are always private, there is a short per-person cooldown, and the Access matrix row “Ask” decides who may ask. Without an AI key on the server, /ask map is off and /ask help shows the closest help sections instead.' },
  ];
}

export function helpSetup(lang: HelpLang): HelpBlock[] {
  if (lang === 'el') return [
    { title: '1. Κόσμος και γλώσσα', body: 'Ένας διαχειριστής του Discord τρέχει /ρυθμίσεις κόσμος και /ρυθμίσεις γλώσσα. Το bot δουλεύει μέσα σε server, όχι σε προσωπικά μηνύματα.' },
    { title: '2. Διακριτικό GrepoData', body: 'Για πληροφορίες City Indexer, ένας διαχειριστής του bot βάζει το διακριτικό του server με /grepodata token. Κάθε διακριτικό GrepoData ανήκει σε έναν μόνο Discord server. Η απάντηση είναι ιδιωτική.' },
    { title: '3. Κανάλια', body: 'Στον πίνακα διαχείρισης όρισε κανάλια για ειδοποιήσεις επιθέσεων, αιτήματα σύνδεσης /είμαι, ζωντανό πίνακα, κατακτήσεις και ανακοινώσεις. Το κανάλι ειδοποιήσεων είναι το πρώτο που χρειάζεσαι αν θέλεις πινγκ για εισερχόμενες επιθέσεις.' },
    { title: '4. Σύνδεση παικτών', body: 'Τα μέλη συνδέονται είτε με /είμαι (ένας λοχαγός ή διαχειριστής πατάει Έγκριση στο κανάλι ή στον πίνακα) είτε με /επαλήθευση έναρξη, βάζοντας τον κωδικό σε όνομα πόλης, και μετά /επαλήθευση έλεγχος.' },
    { title: '5. Κλειδιά συγχρονισμού', body: 'Για στρατεύματα, εισερχόμενες και επιχειρήσεις, κάθε μέλος τρέχει /συγχρονισμός σύνδεση και κολλάει το κλειδί σε ένα συμβατό userscript πελάτη. Το userscript στέλνει μόνο ό,τι δείχνει ήδη ο πελάτης του παιχνιδιού. Δεν γίνονται επιπλέον αιτήματα στο παιχνίδι.' },
    { title: '6. Ρόλοι', body: 'Με /ρόλοι ένας διαχειριστής μπορεί να δίνει αυτόματα ρόλο Discord στους επαληθευμένους και ανά συμμαχία. Αυτό είναι ξεχωριστό από τους λοχαγούς, που ορίζονται ένας-ένας με το Discord user id στον πίνακα, στην ενότητα Διαχειριστές.' },
    { title: '7. Πίνακας πρόσβασης', body: 'Στην ενότητα «Ποιος βλέπει τι» τσέκαρε, ανά καρτέλα και εργαλείο, αν το βλέπουν ασύνδετοι, ανεπιβεβαίωτοι, μέλη, λοχαγοί και συγκεκριμένοι ρόλοι. Από εκεί ορίζονται και τα δικαιώματα των λοχαγών (εγκρίσεις /είμαι, ανακοινώσεις, σχέδια, ειδοποιήσεις, άδειες επιχειρήσεων).' },
    { title: '8. Βοηθοί AI', body: 'Όρισε GEMINI_API_KEY (αρκεί η δωρεάν βαθμίδα) στον server για να ενεργοποιηθεί το AI. Στον πίνακα διαχείρισης, στους Βοηθούς AI: τσέκαρε τον εβδομαδιαίο έλεγχο υγείας συμμαχίας (μέλη που συρρικνώνονται, είναι ανενεργά Ν ημέρες ή χάνουν πόλεις, από δημόσια δεδομένα κόσμου), διάλεξε ημέρα και ώρα και στείλ’ τον σε κανάλι μόνο για διαχειριστές ή/και με DM στους διαχειριστές του bot και στον ιδιοκτήτη· το Εκτέλεση τώρα τον δείχνει στον πίνακα. Εκεί γράφεις και τους κανόνες/FAQ (ένα θέμα ανά παράγραφο, πρώτη γραμμή = τίτλος): από αυτά απαντά το /ρώτα βοήθεια. Την ενότητα τη βλέπουν μόνο οι διαχειριστές του bot και ο ιδιοκτήτης.' },
  ];
  return [
    { title: '1. World and language', body: 'A Discord server admin runs /setup world and /setup language. The bot only works in a server, not in direct messages.' },
    { title: '2. GrepoData token', body: 'For City Indexer intel, a bot admin pastes this server’s token with /grepodata token. Each GrepoData token belongs to one Discord server only. The reply is private.' },
    { title: '3. Channels', body: 'In the admin panel, set channels for incoming-attack pings, /iam link requests, the live board, conquests and announcements. The alerts channel is the first one you want if you need pings for incoming attacks.' },
    { title: '4. Linking players', body: 'Members link either with /iam (a captain or admin hits Approve in the channel or in the panel) or with /verify start, putting the code in a town name, then /verify check.' },
    { title: '5. Sync keys', body: 'For troops, incoming and ops, each member runs /sync link and pastes the key into a compatible client userscript. The userscript sends only what that game client already shows. There are no extra game requests.' },
    { title: '6. Roles', body: 'With /roles an admin can automatically give a Discord role to verified members and per alliance. That is separate from captains, who are assigned one Discord user at a time in the admin panel, under Admins.' },
    { title: '7. Access matrix', body: 'Under “Who sees what”, tick, per tab and tool, whether unlinked, unconfirmed and linked members, captains, and specific Discord roles can see it. Captain permissions (approving /iam, announcements, drawings, alert settings, ops grants) are set there too.' },
    { title: '8. AI helpers', body: 'Set GEMINI_API_KEY (free tier is enough) on the server to turn the AI on. In the admin panel, under AI helpers: tick the weekly alliance health check (members who are shrinking, inactive for N days or losing towns, from public world data), pick the day and hour, and send it to an admins-only channel and/or as a DM to the bot admins and the owner; Run now shows it in the panel. Write your rules and FAQ there too (one topic per paragraph, first line = title): /ask help answers from them. Only bot admins and the owner see this section.' },
  ];
}

export function helpFaq(lang: HelpLang): HelpBlock[] {
  if (lang === 'el') return [
    { title: 'Δεν βλέπω τις εντολές του bot', body: 'Η καθολική καταχώριση στις εντολές του Discord μπορεί να κάνει έως περίπου 1 ώρα μέχρι να εμφανιστούν σε όλους τους server. Δοκίμασε αργότερα ή άνοιξε ξανά το Discord. Αν ο server μόλις πρόσθεσε το bot, περίμενε λίγο.' },
    { title: 'Το διακριτικό GrepoData', body: 'Ένα διακριτικό GrepoData δουλεύει σε έναν μόνο Discord server. Μην το βάλεις σε δεύτερο server. Αν λήξει, ξανατρέξε /grepodata token.' },
    { title: '«Καμία ενεργή εντολή αυτή τη στιγμή»', body: 'Το GrepoData σημειώνει μια ομάδα κοινοποίησης εντολών ως ανενεργή όσο κανείς σε αυτήν δεν έχει ενεργή εντολή. Είναι ήσυχη στιγμή, όχι πρόβλημα: τα Ζωντανά, ο ζωντανός πίνακας στο Discord και η κατάσταση στη διαχείριση γράφουν «καμία ενεργή εντολή αυτή τη στιγμή». Το σφάλμα «δεν ανήκει σε καμία ομάδα» εμφανίζεται μόνο όταν ο λογαριασμός GrepoData του διακομιστή δεν έχει καμία ομάδα για τον κόσμο.' },
    { title: '«Το AI είναι ανενεργό»', body: 'Ο server δεν έχει κλειδί Gemini (GEMINI_API_KEY) ή εξαντλήθηκε προσωρινά το όριο της δωρεάν βαθμίδας. Το /ρώτα χάρτης χρειάζεται το AI· το /ρώτα βοήθεια δείχνει ακόμα τις πιο σχετικές ενότητες και ο έλεγχος υγείας χρησιμοποιεί απλό σημείωμα προτύπου. Περίμενε τη σύντομη αναμονή ανάμεσα στις ερωτήσεις.' },
    { title: '«Δουλεύει μόνο σε server»', body: 'Οι περισσότερες εντολές χρειάζονται guild: τρέξε τις σε κανάλι του server, όχι σε προσωπικό μήνυμα προς το bot.' },
    { title: 'Διέρρευσε το κλειδί συγχρονισμού μου', body: 'Τρέξε πάλι /συγχρονισμός σύνδεση για να βγει νέο κλειδί (το παλιό σταματά να δουλεύει) ή /συγχρονισμός αποσύνδεση για να διαγραφούν το κλειδί και τα συγχρονισμένα δεδομένα. Ένας διαχειριστής μπορεί επίσης να ανακαλέσει το κλειδί από τον πίνακα, στην ενότητα Συγχρονισμός.' },
    { title: 'Απόρρητο και αιτήματα στο παιχνίδι', body: 'Το συμβατό userscript πελάτη στέλνει μόνο ό,τι δείχνει ήδη ο πελάτης του παιχνιδιού για εσένα (στρατεύματα, εισερχόμενες, σχεδιασμένες αποστολές). Δεν ανοίγει επιπλέον αιτήματα προς το παιχνίδι και δεν παίζει το παιχνίδι για λογαριασμό σου. Μπορείς να το κλείσεις ή να ανακαλέσεις το κλειδί ανά πάσα στιγμή.' },
  ];
  return [
    { title: 'I can’t see the bot’s commands', body: 'Global registration of Discord commands can take up to about an hour before they show up in every server. Try again later, or restart the Discord app. If the bot was just added to the server, give it a little time.' },
    { title: 'The GrepoData token', body: 'A GrepoData token works on one Discord server only. Do not paste the same token into a second server. If it expires, run /grepodata token again.' },
    { title: '“No active commands right now”', body: 'GrepoData marks a command-share team inactive while nobody in it has an active command. That is a quiet moment, not a problem: the live panel, the Discord live board and the admin status say “no active commands right now”. The “not in any command-share team” error only appears when the server’s GrepoData account has no team at all for the world.' },
    { title: '“AI is off”', body: 'The server has no Gemini key (GEMINI_API_KEY), or the free-tier quota is used up for now. /ask map needs the AI; /ask help still shows the closest help sections, and the health check uses a plain template note. Wait for the cooldown message to pass between questions.' },
    { title: '“Only works in a server”', body: 'Most commands need a guild: run them in a server channel, not in a direct message to the bot.' },
    { title: 'My sync key leaked', body: 'Run /sync link again to get a new key (the old one stops working), or /sync unlink to delete the key and all synced data. A bot admin can also revoke the key from the admin panel, under Sync.' },
    { title: 'Privacy and game requests', body: 'A compatible client userscript sends only what that game client already shows for you (troops, incoming, planned sends). It does not make extra requests to the game and it does not play the game for you. You can turn it off or revoke the key at any time.' },
  ];
}

/** Flattened text for tests (no particular third-party client name should appear). */
export function helpAllText(): string {
  const bits: string[] = [];
  const add = (c: HelpCmd) => { bits.push(c.en, c.el, c.enDesc, c.elDesc, ...(c.subs ?? []).flatMap((x) => [x.en, x.el, x.enDesc, x.elDesc])); };
  HELP_COMMANDS.forEach(add); add(HELP_CONTEXT_MENU);
  for (const lang of ['en', 'el'] as const) for (const fn of [helpGuide, helpSetup, helpFaq]) for (const b of fn(lang)) bits.push(b.title, b.body);
  return bits.join('\n');
}
