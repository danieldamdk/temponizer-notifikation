// ==UserScript==
// @name         Temponizer -> Pushover + Toast + Mail + SMS + Quick "Intet Svar" (AjourCare)
// @namespace    ajourcare.dk
// @version      8.0.19
// @description  Notifikation ved nye indgaaende vikarbeskeder, interesse og IPnordic-opkald, Pushover/Toast, Mail-status, SMS, hurtig telefonregistrering, vikaroverblik og autorisationskontrol.
// @match        https://ajourcare.temponizer.dk/*
// @grant        GM_xmlhttpRequest
// @grant        GM_info
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @connect      api.pushover.net
// @connect      api.github.com
// @connect      raw.githubusercontent.com
// @connect      ajourcare.temponizer.dk
// @connect      vipvikaraps.sharepoint.com
// @connect      autregwebservice.stps.dk
// @connect      autregweb.stps.dk
// @run-at       document-idle
// @noframes
// @updateURL    https://raw.githubusercontent.com/danieldamdk/temponizer-notifikation/main/temponizer.user.js
// @downloadURL  https://raw.githubusercontent.com/danieldamdk/temponizer-notifikation/main/temponizer.user.js
// ==/UserScript==

(() => {
  'use strict';
  const TP_VERSION = '8.0.19';
  const IS_TEST = globalThis.__TP_TEST_MODE__ === true;

  const PUSHOVER_CONFIG_KEY = 'tpPushoverAppConfigV1';
  const PUSHOVER_CONFIG_TITLE = 'PushoverSetup';
  const MESSAGE_POLL_MS = 15000;
  const INTEREST_POLL_MS = 30000;
  const SUPPRESS_MS = 45000;
  const LOCK_MS = SUPPRESS_MS + 5000;
  const FETCH_TIMEOUT_MS = 12000;
  const INTEREST_DETAIL_CONCURRENCY = 4;
  const GENERAL_HISTORY_BATCH_SIZE = 4;
  const GENERAL_HISTORY_REFRESH_MS = 60000;
  const MESSAGE_SEEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const MESSAGE_SEEN_LIMIT = 512;
  const NOTIFICATION_DELIVERY_TTL_MS = 15 * 60 * 1000;
  const NOTIFICATION_DELIVERY_LIMIT = 96;
  const WORKER_HOVER_CACHE_MS = 5 * 60 * 1000;
  const WORKER_HOVER_CACHE_LIMIT = 80;
  const WORKER_HOVER_HIDE_MS = 100;
  const WORKER_HOVER_CANCEL_PAGE_LIMIT = 20;
  const INCOMING_CALL_LOCK_MS = 12000;
  const INCOMING_CALL_CARD_MS = 30000;
  const INCOMING_CALL_POLL_MS = 5000;
  const OUTGOING_CALL_SUPPRESS_MS = 20000;

  const LEADER_KEY = 'tpLeaderV3';
  const HEARTBEAT_MS = 5000;
  const LEASE_MS = 75000;
  const MUTEX_LEASE_MS = 15000;
  const MUTEX_WAIT_MS = 5000;
  const TAB_ID = globalThis.crypto?.randomUUID?.() || ('tab-' + Math.random().toString(36).slice(2) + Date.now());

  const GH_OWNER = 'danieldamdk';
  const GH_REPO = 'temponizer-notifikation';
  const GH_BRANCH = 'main';
  const SCRIPT_RAW_URL = `https://raw.githubusercontent.com/${GH_OWNER}/${GH_REPO}/${GH_BRANCH}/temponizer.user.js`;

  const TP_MAIL_PUSH = {
    key: 'tpPushEnableMailIndividualV1',
    spSite: 'https://vipvikaraps.sharepoint.com/sites/Vikarkonsulenter',
    listTitle: 'TemponizerSettings',
    itemTitle: 'PushoverMailFeedV1',
    loginUrl: 'https://vipvikaraps.sharepoint.com/sites/Vikarkonsulenter/Lists/TemponizerSettings/AllItems.aspx',
    pollMs: 30000
  };

  const TP_CALL_QUEUE = {
    spSite: TP_MAIL_PUSH.spSite,
    listTitle: 'TemponizerCalls',
    pollMs: INCOMING_CALL_POLL_MS,
    batchSize: 20,
    notificationMaxAgeMs: 10 * 60 * 1000
  };
  const TP_IPNORDIC_SETUP = {
    itemTitle: 'IPnordicSetup',
    dataField: 'SetupData',
    verifiedKey: 'tpIPnordicVerifiedV1',
    verificationEvent: 'tp-ipnordic-verified',
    testWaitMs: 90000
  };

  const ORIGIN = globalThis.location?.origin || 'https://ajourcare.temponizer.dk';
  const MSG_COUNTER_URL = ORIGIN + '/index.php?page=get_comcenter_counters&ajax=true';
  const MSG_LIST_BASE = ORIGIN + '/index.php?page=get_comcenter_contents&ajax=true&vagt_avail_id=0&vikar_id=0&kontor_id=0&hidemsg=false&comcentertype=';
  const MSG_LIST_URLS = Object.freeze({
    vagt: MSG_LIST_BASE + 'vagt',
    generel: MSG_LIST_BASE + 'gen',
    allGenerel: MSG_LIST_BASE.replace('hidemsg=false', 'hidemsg=true') + 'gen'
  });
  const AUTREG_API_URL = 'https://autregwebservice.stps.dk/api/AutReg/GetHealthProfessionals';
  const INTEREST_URL = ORIGIN + '/index.php?page=freevagter';
  const INTEREST_DETAIL_URL = ORIGIN + '/index.php?page=update_vikar_synlighed_from_list&ajax=true';
  const SMS_SETTINGS_URL = ORIGIN + '/index.php?page=showmy_settings';

  const ST_MSG_KEY = 'tpMessageStateV5';
  const ST_INT_KEY = 'tpInterestStateV3';
  const PANEL_COLLAPSED_KEY = 'tpPanelCollapsedV1';
  const NOTIFICATION_DELIVERY_KEY = 'tpNotificationDeliveryV1';
  const TOAST_EVT_KEY = 'tpToastEventV2';
  const INCOMING_CALL_LOCK_KEY = 'tpIncomingCallLockV1';
  const INCOMING_CALL_QUEUE_STATE_KEY = 'tpIncomingCallQueueStateV1';
  const OUTGOING_CALL_RECENT_KEY = 'tpRecentOutgoingCallsV1';
  const INCOMING_CALL_HASH_PREFIX = '#tp-call=';
  const QUICK_NO_ANSWER_TEXT = 'Intet Svar';
  const QUICK_CALL_REGISTRATION_OPTIONS = Object.freeze([
    QUICK_NO_ANSWER_TEXT,
    'Ja tak',
    'Nej Tak'
  ]);
  const QUICK_NO_ANSWER_LINK_SELECTOR = 'a[onclick*="RingVikarOp("]';
  const WORKER_HOVER_CACHE_KEY = 'tpWorkerHoverCacheV2';
  const WORKER_ROW_SELECTOR = 'tr[id^="row_"]';
  const WORKER_SICK_COLOR = '#b32727';
  const WORKER_WITHDRAWN_COLOR = '#1736e6';

  let messagePollInFlight = false;
  let lastMessagePartialState = null;
  let interestPollInFlight = false;
  let incomingCallPollInFlight = false;
  let incomingCallUserEmail = '';
  let incomingCallUserEmailCheckedAt = 0;
  let incomingCallQueueErrorNotifiedAt = 0;
  let ipnordicSetupConfigCache = null;
  let tpMailRefreshInFlight = false;
  let tpMailRefreshGeneration = 0;
  let tpMailPushTimer = null;
  const MAIL_STATUS_KEY = 'tpMailStatusV2';
  const MAIL_FEED_STATE_KEY = 'tpMailFeedStateV1';
  const MAIL_MAX_AGE_MS = 10 * 60 * 1000;
  let tpSpDigestCache = { value: '', expires: 0 };

  const workerHoverRequests = new Map();
  const eventJournal = createEventJournal();

  function createEventJournal() {
    const databaseName = 'tpEventJournalV1';
    const maxAge = 7 * 86400000, maxEntries = 2000, maxEntryBytes = 768;
    const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
    const kinds = new Set(['messages','interest','mail','phone','runtime']);
    const stages = new Set(['detected','poll','delivery','call','start']);
    const statuses = new Set(['ok','partial','baseline','failed','timeout','login','network','http','unknown',
      'queued','sending','sent','retry','waiting','blocked','cancelled','expired','handled','ignored','duplicate']);
    const causes = new Set(['source','recipient','configuration','unknown']);
    const kindLabels = {messages:'Beskeder',interest:'Interesser',mail:'Mail',phone:'Telefon',runtime:'Script'};
    const stageLabels = {detected:'Opdaget',poll:'Kontrol',delivery:'Afsendelse',call:'Opkald',start:'Start'};
    const statusLabels = {ok:'OK',partial:'Ufuldstændig',baseline:'Startniveau',failed:'Fejl',timeout:'Timeout',login:'Login kræves',
      network:'Netværksfejl',http:'Serverfejl',unknown:'Ukendt udfald',queued:'I kø',sending:'Sender',sent:'Accepteret af Pushover',
      retry:'Nyt forsøg afventer',waiting:'Afventer',blocked:'Stoppet',cancelled:'Annulleret',expired:'Udløbet',handled:'Vist',ignored:'Ignoreret',duplicate:'Dublet'};
    let ready = false, unavailable = false, databasePromise = null, pending = [], memory = [], timer = null, flushing = null, dropped = 0;
    const sampled = new Map(), failedScopes = new Set();
    const newTrace = () => { try { return crypto.randomUUID(); } catch (_) { return ''; } };
    const validTrace = value => typeof value === 'string' && uuid.test(value);
    function sanitize(value) {
      if (!value || !validTrace(value.id) || !kinds.has(value.kind) || !stages.has(value.stage) || !statuses.has(value.status)) return null;
      if (!Number.isFinite(value.at) || value.at < Date.now()-maxAge || value.at > Date.now()+60000) return null;
      if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value.version)) return null;
      const row = {id:value.id,at:value.at,version:value.version,kind:value.kind,stage:value.stage,status:value.status};
      if (validTrace(value.trace)) row.trace = value.trace;
      if (causes.has(value.cause)) row.cause = value.cause;
      for (const key of ['count','attempt','durationMs']) {
        if (Number.isFinite(value[key]) && value[key]>=0 && value[key]<=3600000) row[key]=Math.round(value[key]);
      }
      return JSON.stringify(row).length*2 <= maxEntryBytes ? row : null;
    }
    function open() {
      if (unavailable) return Promise.resolve(null);
      if (databasePromise) return databasePromise;
      databasePromise = new Promise(resolve => {
        let settled = false;
        const finish = db => { if (settled) { db?.close(); return; } settled=true; clearTimeout(timeout); if (!db) unavailable=true; resolve(db); };
        const timeout = setTimeout(()=>finish(null),5000);
        try {
          const request = indexedDB.open(databaseName,1);
          request.onupgradeneeded = () => {
            const db = request.result;
            db.createObjectStore('events',{keyPath:'id'}).createIndex('at','at');
            db.createObjectStore('meta');
          };
          request.onerror = request.onblocked = () => finish(null);
          request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => { db.close(); databasePromise=null; };
            finish(db);
          };
        } catch (_) { finish(null); }
      });
      return databasePromise;
    }
    function transaction(db, rows) {
      return new Promise((resolve,reject) => {
        const tx = db.transaction(['events','meta'],'readwrite');
        const store = tx.objectStore('events');
        let finished = false;
        const timer = setTimeout(()=>{try {tx.abort();} catch (_) {} if (!finished) {finished=true;reject(new Error('Journal timeout'));}},5000);
        const done = error => {if (finished) return;finished=true;clearTimeout(timer);error?reject(error):resolve();};
        tx.oncomplete = () => done();
        tx.onabort = tx.onerror = () => done(new Error('Journal storage unavailable'));
        for (const row of rows) {const clean=sanitize(row);if(clean)store.put(clean);}
        const expired = store.index('at').openCursor(IDBKeyRange.upperBound(Date.now()-maxAge,true));
        expired.onsuccess = () => {
          const cursor = expired.result;
          if (cursor) {cursor.delete();cursor.continue();return;}
          const count = store.count();
          count.onsuccess = () => {
            let excess = count.result-maxEntries;
            if (excess<=0) return;
            tx.objectStore('meta').put(Date.now(),'overflowAt');
            const oldest=store.index('at').openCursor();
            oldest.onsuccess=()=>{const item=oldest.result;if(item&&excess-->0){item.delete();item.continue();}};
          };
        };
      });
    }
    function flush() {
      if (timer) clearTimeout(timer);
      timer = null;
      if (!ready) return Promise.resolve();
      if (flushing) return flushing;
      flushing = (async()=>{
        try {
          const db=await open();
          if(!db){pending=[];return;}
          do {await transaction(db,pending.splice(0,100));} while(pending.length);
        } catch (_) {unavailable=true;pending=[];}
      })().finally(()=>{flushing=null;});
      return flushing;
    }
    function record(kind,stage,status,data={}) {
      try {
        if(!ready)return;
        const row=sanitize({...data,id:newTrace(),at:Date.now(),version:TP_VERSION,kind,stage,status});
        if(!row)return;
        memory=memory.filter(item=>item.at>=Date.now()-maxAge).slice(-199);memory.push(row);
        if(unavailable)return;
        if(pending.length>=1000){dropped++;return;}
        pending.push(row);
        if(!timer)timer=setTimeout(()=>void flush(),250);
      } catch (_) {}
    }
    function observe(scope,event,data={}) {
      try {
        if(!ready||!kinds.has(scope))return;
        if(data.measurement==='request' && ['mail','phone'].includes(scope))return;
        if(scope==='runtime'){if(event==='start')record(scope,'start','ok');return;}
        if(event==='snapshot'&&data.count>0&&['messages','interest'].includes(scope)) {
          record(scope,'detected',data.outcome==='partial'?'partial':'ok',{count:data.count});
        }
        if(scope==='phone'&&['call','test'].includes(event)) {
          record(scope,'call',statuses.has(data.outcome)?data.outcome:'unknown');return;
        }
        if(!['snapshot','error','finish','slow'].includes(event))return;
        if(['messages','interest'].includes(scope)&&['finish','slow'].includes(event))return;
        const status=event==='error'?(statuses.has(data.outcome)?data.outcome:'failed')
          : ['partial','baseline'].includes(data.outcome)?data.outcome:'ok';
        if(event==='error')failedScopes.add(scope);
        const recovered=status==='ok'&&failedScopes.delete(scope);
        const sampleKey=scope+(event==='error'?':error:'+status:':poll');
        const previous=sampled.get(sampleKey), interval=status==='ok'?3600000:300000;
        if(!recovered&&previous?.status===status&&Date.now()-previous.at<interval)return;
        sampled.set(sampleKey,{status,at:Date.now()});
        record(scope,'poll',status,{durationMs:data.durationMs});
      } catch (_) {}
    }
    function delivery(job,previous) {
      try {
        if(previous?.status===job.status&&previous?.attempts===job.attempts&&previous?.reason===job.reason)return;
        const kind={msg:'messages',int:'interest',mail:'mail'}[job.kind];
        if(!kind)return;
        let cause;
        if(job.status==='waiting'||job.status==='blocked')cause=/SharePoint/.test(job.reason||'')?'configuration'
          : /modtager|Pushover-nøgle/.test(job.reason||'')?'recipient':/kontrol|initialisering/.test(job.reason||'')?'source':'unknown';
        record(kind,'delivery',job.status,{trace:job.diagnosticTrace,attempt:job.attempts,
          count:Array.isArray(job.events)?job.events.length:undefined,cause});
      } catch (_) {}
    }
    async function report(limit=maxEntries) {
      await flush();
      let rows=[],overflowAt=0;
      try {
        const db=await open();
        if(db) {
          const result=await new Promise((resolve,reject)=>{
            const tx=db.transaction(['events','meta'],'readonly');
            const all=tx.objectStore('events').getAll(),overflow=tx.objectStore('meta').get('overflowAt');
            const timer=setTimeout(()=>{try{tx.abort();}catch(_){}reject(new Error('Journal timeout'));},5000);
            tx.oncomplete=()=>{clearTimeout(timer);resolve({rows:all.result,overflowAt:overflow.result});};
            tx.onerror=tx.onabort=()=>{clearTimeout(timer);reject(new Error('Journal unavailable'));};
          });
          rows=result.rows;overflowAt=result.overflowAt;
        }
      } catch (_) {unavailable=true;}
      if(unavailable)rows=memory;
      const clean=rows.map(sanitize).filter(Boolean).sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id)).slice(0,maxEntries);
      const size=Number.isInteger(limit)?Math.max(0,Math.min(maxEntries,limit)):maxEntries;
      return {schema:1,retentionDays:7,maxEntries,maxEntryBytes,storageAvailable:!unavailable,
        truncated:dropped>0||(Number.isFinite(overflowAt)&&overflowAt>=Date.now()-maxAge),
        count:clean.length,entries:clean.slice(0,size)};
    }
    async function show() {
      document.getElementById('tpEventJournalDialog')?.remove();
      const dialog=document.createElement('dialog');dialog.id='tpEventJournalDialog';dialog.setAttribute('aria-label','Hændelser - seneste 7 dage');
      dialog.style.cssText='box-sizing:border-box;width:660px;max-width:calc(100vw - 24px);max-height:80vh;overflow:auto;padding:14px;border:1px solid #bcc4ca;border-radius:4px;background:#fff;color:#20272b;font:12px/1.5 Arial,sans-serif;letter-spacing:0';
      dialog.innerHTML='<button type="button" data-close aria-label="Luk" style="float:right;width:28px;height:28px">&times;</button>'
        +'<strong>Hændelser - seneste 7 dage</strong><div class="tpFilters">'
        +'<select aria-label="Dato" data-date><option value="">Alle datoer</option></select>'
        +'<select aria-label="Område" data-kind><option value="">Alle områder</option></select>'
        +'<div role="status" data-status>Indlæser…</div></div><div data-rows role="table" aria-label="Hændelser"></div>'
        +'<footer>Kontrollér telefonen for at se, om notifikationen blev vist.</footer>';
      settingsHeader(dialog,'history');
      dialog.querySelector('[data-close]').onclick=()=>dialog.close();
      dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.appendChild(dialog);dialog.showModal();
      const data=await report();if(!dialog.isConnected)return;
      const dateKey=at=>{const date=new Date(at);return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');};
      const dates=dialog.querySelector('[data-date]'),kind=dialog.querySelector('[data-kind]');
      for(const date of [...new Set(data.entries.map(row=>dateKey(row.at)))])dates.add(new Option(date.split('-').reverse().join('.'),date));
      for(const [value,label] of Object.entries(kindLabels))kind.add(new Option(label,value));
      const render=()=>{
        const rows=data.entries.filter(row=>(!dates.value||dateKey(row.at)===dates.value)&&(!kind.value||row.kind===kind.value));
        dialog.querySelector('[data-status]').textContent=(data.storageAvailable?'':'Kun denne fane: lagring utilgængelig. ')
          +(data.truncated?'Loggrænsen er nået. ':'')+(rows.length?Math.min(200,rows.length)+' af '+rows.length+' hændelser':'Ingen hændelser');
        const list=dialog.querySelector('[data-rows]');list.replaceChildren();
        if (rows.length) settingsRow(list,['Tid','Trin','Status','Reference'],true);
        for(const row of rows.slice(0,200)) {
          const line=settingsRow(list,[
            new Date(row.at).toLocaleString('da-DK',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}),
            kindLabels[row.kind]+' · '+stageLabels[row.stage],
            statusLabels[row.status]+(row.count!=null?' · antal '+row.count:'')+(row.attempt!=null?' · forsøg '+row.attempt:''),
            row.trace?'#'+row.trace.slice(0,8):'–'
          ]);
          if(row.trace)line.title=row.trace;
        }
      };
      dates.onchange=kind.onchange=render;render();
    }
    function init() {
      if(ready)return;ready=true;void flush();
      window.addEventListener('pagehide',()=>void flush());
    }
    return {init,observe,delivery,record,flush,report,show,newTrace,validTrace};
  }
  // Diagnostics accept only fixed event names, enums and bounded counters, never payloads.
  const diagnostics = createDiagnostics();
  const diagnosticSharing = createDiagnosticSharing();

  function createDiagnosticSharing() {
    const repository = 'danieldamdk/temponizer-diagnostics';
    const base = 'https://api.github.com/repos/' + repository;
    const configKey = 'tpDiagnosticSharingV1';
    const stateKey = 'tpDiagnosticSharingStatusV1';
    const intentKey = 'tpDiagnosticSharingIntentV1';
    const interval = 15 * 60 * 1000;
    let busy = false, initialized = false, configurationGeneration = 0;
    function config() {
      try {
        const value = GM_getValue(configKey, null);
        return value && /^github_pat_[A-Za-z0-9_]+$/.test(value.token || '') && /^[a-f0-9-]{36}$/.test(value.id || '') ? value : null;
      } catch (_) { return null; }
    }
    function status() {
      const value = loadJson(stateKey, {}) || {};
      return { lastSuccess:clampInteger(value.lastSuccess), nextAttempt:clampInteger(value.nextAttempt), failures:Math.min(6,clampInteger(value.failures)),
        state:['ok','failed','blocked','sending'].includes(value.state) ? value.state : 'idle' };
    }
    function paint() {
      const node = document.getElementById('tpDiagSharingStatus');
      if (!node) return;
      const saved = status();
      const text = !config()?.enabled ? 'Deling slået fra' : saved.state === 'sending' ? 'Sender diagnose…'
        : saved.state === 'blocked' ? 'Deling stoppet: kontrollér adgang'
        : saved.state === 'failed' ? 'Deling fejlede; prøver igen senere'
        : saved.lastSuccess ? 'Delt ' + new Date(saved.lastSuccess).toLocaleTimeString('da-DK',{hour:'2-digit',minute:'2-digit'}) : 'Afventer første rapport';
      if (node.textContent !== text) node.textContent = text;
    }
    function saveStatus(value) { saveJson(stateKey,value); paint(); }
    function blockedError() { return Object.assign(new Error('Diagnostic sharing unavailable'),{blocked:true}); }
    function request(token, path = '', method = 'GET', payload) {
      return new Promise((resolve,reject)=>{
        let handle, settled = false;
        const finish = (error, value) => {
          if (settled) return; settled = true; clearTimeout(timer);
          if (error) reject(error); else resolve(value);
        };
        const timer = setTimeout(()=>{finish(new Error('Timeout'));try {handle?.abort();} catch (_) {}},15000);
        try {
          handle = GM_xmlhttpRequest({method,url:base+path,anonymous:true,redirect:'error',timeout:15000,
            headers:{'Accept':'application/vnd.github+json','Content-Type':'application/json','Authorization':'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28'},
            data:payload ? JSON.stringify(payload) : undefined,
            onload:response=>{
              if (response.status < 200 || response.status >= 300) {
                return finish(Object.assign(new Error('Diagnostic upload rejected'),{status:response.status,blocked:[401,403,404].includes(response.status)}));
              }
              try {
                if (response.finalUrl && new URL(response.finalUrl).origin !== 'https://api.github.com') throw blockedError();
                finish(null,JSON.parse(response.responseText));
              } catch (_) {finish(blockedError());}
            },
            onerror:()=>finish(new Error('Diagnostic network error')),
            ontimeout:()=>finish(new Error('Timeout')),
            onabort:()=>finish(new Error('Diagnostic request cancelled'))
          });
        } catch (_) {finish(new Error('Diagnostic request unavailable'));}
      });
    }
    async function verifyRepository(token) {
      const repo = await request(token);
      if (repo?.private !== true || repo.full_name !== repository || repo.archived || repo.has_issues !== true) throw blockedError();
    }
    async function body(id) {
      const report = diagnostics.report();
      // Only the original public fields of a sanitized event may leave this tab.
      // A new local measurement must never become shared by default.
      const pick = (row,keys) => Object.fromEntries(keys.filter(key=>Object.hasOwn(row,key) &&
        ['number','string','boolean'].includes(typeof row[key])).map(key=>[key,row[key]]));
      const journal = await eventJournal.report(100);
      const history = pick(journal,['schema','retentionDays','maxEntries','maxEntryBytes','storageAvailable','truncated','count']);
      history.entries = journal.entries.map(row=>pick(row,['id','at','version','kind','stage','status','trace','cause','count','attempt','durationMs']));
      const sharedFields = ['at','sequence','scope','event','annualStop','outcome','measurement','durationMs','count','pending','attempt','httpStatus','operation'];
      const entries = report.runtimes.flatMap(runtime => runtime.entries.map(row=>
        ({...pick(row,sharedFields),runtime:runtime.runtime,version:runtime.version})))
        .sort((a,b)=>b.at-a.at).slice(0,200);
      const payload = {
        schema:1,version:TP_VERSION,generatedAt:report.generatedAt,detailed:report.detailed,
        storageAvailable:report.storageAvailable,entries,history
      };
      let json = JSON.stringify(payload);
      while (json.length > 57000 && (entries.length || history.entries.length)) {
        const oldLog = entries.at(-1)?.at ?? Infinity, oldHistory = history.entries.at(-1)?.at ?? Infinity;
        if (oldLog <= oldHistory) entries.pop(); else history.entries.pop();
        json = JSON.stringify(payload);
      }
      return '<!-- tp-diagnostics-v1:' + id + ' -->\n```json\n' + json + '\n```';
    }
    async function sync(force = false) {
      if (busy || (!force && !isLeader()) || !config()?.enabled) return;
      busy = true;
      try {
        await withCrossTabProcessLock('diagnostic-sharing',async()=>{
          const current = config(),previous = status();
          if (!current?.enabled || (!force && (previous.state === 'blocked' || previous.nextAttempt > now()))) return;
          const sending = {...previous,state:'sending',nextAttempt:now()+interval};
          // Persist the schedule before sending so a tab closing cannot create a retry storm.
          localStorage.setItem(stateKey,JSON.stringify(sending));
          paint();
          try {
            await verifyRepository(current.token);
            const title = '[TP Diagnose] ' + current.id;
            const marker = '<!-- tp-diagnostics-v1:' + current.id + ' -->';
            let issue;
            if (Number.isInteger(current.issue) && current.issue > 0) {
              issue = await request(current.token,'/issues/'+current.issue);
              if (issue.title !== title || !String(issue.body || '').startsWith(marker) || issue.pull_request || issue.state !== 'open') throw blockedError();
            } else {
              const issues = await request(current.token,'/issues?state=all&per_page=100&sort=created&direction=desc');
              if (!Array.isArray(issues)) throw blockedError();
              issue = issues.find(row=>row.title===title && !row.pull_request && String(row.body || '').startsWith(marker));
              if ((!issue && issues.length===100) || (issue && issue.state !== 'open')) throw blockedError();
            }
            const latest = config();
            if (!latest?.enabled || latest.id !== current.id || latest.token !== current.token) return;
            const reportBody = await body(current.id);
            const afterReport = config();
            if (!afterReport?.enabled || afterReport.id !== current.id || afterReport.token !== current.token) return;
            if (reportBody.length > 60000) throw blockedError();
            const result = issue
              ? await request(current.token,'/issues/'+issue.number,'PATCH',{body:reportBody})
              : await request(current.token,'/issues','POST',{title,body:reportBody});
            if (!Number.isInteger(result?.number) || result.title !== title || result.body !== reportBody || result.pull_request) throw blockedError();
            if (config()?.id === current.id) GM_setValue(configKey,{...config(),issue:result.number});
            saveStatus({state:'ok',lastSuccess:now(),nextAttempt:now()+interval,failures:0});
          } catch (error) {
            const failures = Math.min(6,previous.failures+1);
            saveStatus({...previous,state:error.blocked ? 'blocked' : 'failed',failures,nextAttempt:now()+Math.min(3600000,interval*2**(failures-1))});
          }
        });
      } catch (_) {
        // Diagnostics must never propagate failures into the operational pollers.
      } finally {busy = false;paint();}
    }
    async function enable(token) {
      const generation = ++configurationGeneration;
      const intent = crypto.randomUUID();
      localStorage.setItem(intentKey,intent);
      const prior = config();
      token = String(token || '').trim() || prior?.token || '';
      if (!/^github_pat_[A-Za-z0-9_]+$/.test(token)) throw blockedError();
      await verifyRepository(token);
      if (generation !== configurationGeneration || localStorage.getItem(intentKey) !== intent) return false;
      GM_setValue(configKey,{enabled:true,token,id:prior?.id || crypto.randomUUID(),issue:prior?.issue || 0});
      saveStatus({...status(),state:'idle',nextAttempt:0,failures:0});
      await sync(true);
      return status().state === 'ok';
    }
    function disable() {
      configurationGeneration += 1;
      try {localStorage.setItem(intentKey,crypto.randomUUID());} catch (_) {}
      const current = config();
      if (current) GM_setValue(configKey,{...current,enabled:false});
      paint();
    }
    function show() {
      document.getElementById('tpDiagSharingDialog')?.remove();
      const dialog=document.createElement('dialog');dialog.id='tpDiagSharingDialog';dialog.setAttribute('aria-label','Privat diagnosedeling');
      dialog.style.cssText='box-sizing:border-box;width:380px;max-width:calc(100vw - 24px);max-height:75vh;overflow:auto;padding:14px;border:1px solid #bcc4ca;border-radius:4px;background:#fff;color:#20272b;font:12px/1.5 Arial,sans-serif;letter-spacing:0';
      dialog.innerHTML='<strong>Privat diagnosedeling</strong><button type="button" data-close aria-label="Luk" style="float:right;width:28px;height:28px">&times;</button>'
        + '<div>Privat projekt på GitHub · '+repository+'</div>'
        + '<div class="tpAboutSharing"><b>Hvad bliver delt?</b>Et teknisk udsnit af log og hændelser. Når du vælger Gem og test, kontrolleres adgangen, og scriptet forsøger at dele den første rapport.</div>'
        + '<label>GitHub-adgangsnøgle<input type="password" autocomplete="off" data-token style="display:block;box-sizing:border-box;width:100%;margin:4px 0 10px;padding:6px" placeholder="'+(config()?'Gemt nøgle bevares':'github_pat_…')+'"></label>'
        + '<div role="status" data-status></div>'
        + '<footer><button type="button" class="tp-diagnostic-button" data-enable>Gem og test</button><button type="button" class="tp-diagnostic-button" data-disable>Slå deling fra</button></footer>';
      settingsHeader(dialog,'lock');
      const output=dialog.querySelector('[data-status]');
      output.textContent=config()?.enabled?'Deling aktiv':'Deling slået fra';
      dialog.querySelector('[data-close]').onclick=()=>dialog.close();
      dialog.querySelector('[data-disable]').onclick=()=>{disable();output.textContent='Deling slået fra';};
      dialog.querySelector('[data-enable]').onclick=async event=>{
        const button=event.target;button.disabled=true;output.textContent='Kontrollerer privat adgang…';
        const input=dialog.querySelector('[data-token]'),token=input.value;input.value='';
        try {output.textContent=await enable(token)?'Rapport delt':'Kunne ikke dele rapporten; kontrollér rettigheder';}
        catch (_) {output.textContent='Adgang afvist. Brug en begrænset nøgle til det private repository.';}
        finally {button.disabled=false;}
      };
      dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.appendChild(dialog);dialog.showModal();
    }
    function init() {
      if (initialized) return;initialized=true;
      setInterval(()=>void sync(),60000);
      window.addEventListener('storage',event=>{if(event.key===stateKey) paint();});
      void sync();
    }
    return {init,sync,enable,disable,status,paint,show};
  }

  function createDiagnostics() {
    const prefix = 'tpDiagLogV1_';
    const controlKey = 'tpDiagDetailUntilV1';
    const maxAge = 86400000;
    const maxEntries = 300;
    const maxBytes = 65536;
    const maxLogs = 8;
    const scopes = new Set(['runtime', 'messages', 'interest', 'phone', 'mail', 'sms', 'worker', 'authorization', 'update', 'network', 'html', 'lock', 'push']);
    const events = new Set(['start', 'finish', 'error', 'slow', 'leader', 'visibility', 'skip', 'snapshot', 'queue', 'call', 'test', 'detail', 'lag', 'storage']);
    const outcomes = new Set(['ok', 'failed', 'timeout', 'login', 'network', 'http', 'unknown', 'leader', 'follower', 'visible', 'hidden', 'inflight', 'duplicate', 'ignored', 'handled', 'baseline', 'pending', 'queued', 'sending', 'sent', 'retry', 'waiting', 'blocked', 'cancelled', 'expired', 'enabled', 'disabled', 'missing', 'partial', 'fallback']);
    const numbers = ['durationMs', 'count', 'pending', 'attempt', 'httpStatus', 'operation'];
    const measurementLabels = {request:'Netværkskald', operation:'Samlet kontrol', processing:'Lokal behandling', wait:'Ventetid på lås'};
    const steps = {account:'Telefonkonto', queue:'Telefonkø', lookup:'Nummeropslag', mail:'Mailoversigt',
      setup:'Telefonopsætning', drift:'Driftskonto', pushSetup:'Pushover-opsætning', badge:'Overleveringsmærke',
      handover:'Overlevering', handoverAccount:'Overleveringskonto', handoverMail:'Overleveringsmail',
      weekly:'Ugerapport', context:'SharePoint-skriveadgang', settings:'Indstillinger', other:'Øvrige SharePoint-kald'};
    const timeoutSources = {timer:'Scriptets tidsgrænse',transport:'Tampermonkeys tidsgrænse'};
    let checkSequence = 0;
    const nextCheck = () => checkSequence = checkSequence % 3600000 + 1;
    const annualStops = {manual:'Manuelt stop',deadline:'Tidsgrænse på én time',account:'Kontoskift eller ukendt konto',list:'Liste ændret',
      profile:'Profil ikke bekræftet',limit:'Opslagsgrænse',timeout:'Svartid overskredet',network:'Netværksfejl',pressure:'Serverbelastning',
      server:'Serverfejl',scope:'Grundlag ændret',changed:'Profil eller attest ændret',source:'Ukendt svar',save:'Gemning uafklaret'};
    const labels = { runtime:'Script', messages:'Beskeder', interest:'Interesser', phone:'Telefon', mail:'Mail', sms:'SMS', worker:'Vikaroverblik', authorization:'Autorisation', update:'Opdatering', network:'Netværk', html:'HTML', lock:'Flerfanelås', push:'Pushover' };
    const eventLabels = {start:'Start',finish:'Afsluttet',error:'Fejl',slow:'Langsomt',leader:'Faneansvar',visibility:'Synlighed',skip:'Sprunget over',snapshot:'Kontrol',queue:'Afsendelse',call:'Opkald',test:'Telefontest',detail:'Detaljelog',lag:'Forsinkelse',storage:'Lagring'};
    const outcomeLabels = {ok:'OK',failed:'mislykket',timeout:'tidsgrænse nået',login:'login/adgang',network:'netværk',http:'serversvar',unknown:'uafklaret',leader:'ansvarlig fane',follower:'anden fane har ansvaret',visible:'synlig',hidden:'i baggrunden',inflight:'allerede i gang',duplicate:'dublet',ignored:'ignoreret',handled:'vist',baseline:'startniveau',pending:'afventer',queued:'i kø',sending:'sender',sent:'sendt',retry:'nyt forsøg',waiting:'venter',blocked:'stoppet',cancelled:'annulleret',expired:'udløbet',enabled:'slået til',disabled:'slået fra',missing:'mangler',partial:'ufuldstændig',fallback:'reserveløsning'};
    let ready = false, entries = [], detailedUntil = 0, flushTimer = null, expiryTimer = null, lagTimer = null;
    let dirty = false, storageFailed = false, lastLeader = null, operation = 0, lastPruneAt = 0;
    const sampledAt = new Map();
    const tick = () => { try { return performance.now(); } catch (_) { return Date.now(); } };
    const active = () => ready && detailedUntil > Date.now();
    const safeCount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 3600000;

    // Local to this runtime. No additional storage writes, external sharing or raw request data.
    const spFrom = Date.now(), spSources = new Map(), spRecent = [], spPauses = new Map();
    const spLimit = 96, spMax = 2147483647;
    const activeReads = new Set();
    let spActive = 0, spPeak = 0;
    const spKnown = step => typeof step === 'string' && step !== 'lookup' && Object.hasOwn(steps,step);
    const spCount = (row,key) => row[key] = Math.min(spMax,(row[key] || 0) + 1);
    const spElapsed = since => Math.min(spMax,Math.max(0,Math.round(tick() - since)));

    // Same-tab passive observations only. No additional timers, storage access, requests or event journal entries.
    const ticks = [], waits = [], delays = [], references = [], states = [];
    const pollTotals = {}, lockTotals = {}, referenceTotals = {}, delayTotals = {};
    let observedLeader = null;
    const leaderHint = () => observedLeader;
    const hiddenNow = () => globalThis.document?.hidden === true;
    const moment = () => ({at:Date.now(),hidden:hiddenNow(),leader:leaderHint()});
    const statusCode = value => Number.isInteger(value) && value>=100 && value<=599 ? value : null;
    function keep(series,row) {
      series.push(row);
      if (series.length>spLimit) series.shift();
    }
    // A tab can become leader on wake before the next heartbeat. Keep this observation
    // separate from the persisted heartbeat history, without rereading localStorage.
    function observeLeader(value) {
      if (typeof value!=='boolean' || value===observedLeader) return;
      observedLeader = value;
      keep(states,{...moment(),event:'leader'});
    }
    function tally(totals,channel,sample) {
      const row = totals[channel] ??= {count:0,hidden:0,leader:0,follower:0};
      spCount(row,'count');
      if (sample.hidden) spCount(row,'hidden');
      if (sample.leader!==null) spCount(row,sample.leader?'leader':'follower');
      return row;
    }
    function pollTick(channel,dueAt,reason,leader) {
      if (!['phone','mail','messages','interest','push'].includes(channel) ||
          !['timer','startup','online','visible','takeover','resume','worker','recovery'].includes(reason)) return;
      observeLeader(leader);
      const sample = {...moment(),channel,reason,plannedAt:null,lagMs:null};
      const row = tally(pollTotals,channel,sample);
      spCount(row,reason);
      // dueAt is a monotonic timestamp. Convert only at invocation, avoiding wall clock drift.
      const delta = Number.isFinite(dueAt) && dueAt>=0 ? Math.round(tick()-dueAt) : null;
      if (delta!==null && delta>=-60000 && delta<=spMax) {
        sample.plannedAt = sample.at-delta;
        sample.lagMs = Math.max(0,delta);
        spCount(row,'scheduled');
        row.maxLagMs = Math.max(row.maxLagMs || 0,sample.lagMs);
        if (sample.lagMs>=1000) spCount(row,'late1000');
      }
      keep(ticks,sample);
    }
    const pendingWaits = [];
    function lockElapsed(sample,start) {
      return Math.min(spMax,Math.max(spElapsed(start),Date.now()-sample.at));
    }
    function lockTiming(name) {
      const channel = name==='incoming-call-queue' ? 'queue' : name==='mail-state' ? 'mail' : null;
      if (!channel) return;
      const sample = {...moment(),channel}, start = tick();
      const pending = {sample,start};
      keep(pendingWaits,pending);
      let done = false;
      return outcome => {
        if (done || !['acquired','fallback','failed','timeout','cancelled'].includes(outcome)) return;
        done = true;
        const index = pendingWaits.indexOf(pending);
        if (index >= 0) pendingWaits.splice(index,1);
        const row = tally(lockTotals,channel,sample);
        spCount(row,outcome);
        sample.durationMs = lockElapsed(sample,start);
        row.maxWaitMs = Math.max(row.maxWaitMs || 0,sample.durationMs);
        keep(waits,{...sample,outcome,end:Date.now(),endHidden:hiddenNow(),endLeader:leaderHint()});
      };
    }
    function mailDelay(reason,elapsedMs) {
      if (!['normal','released','limit','overdue','resume'].includes(reason) || !safeCount(elapsedMs) || !Number.isInteger(elapsedMs)) return;
      spCount(delayTotals,reason);
      keep(delays,{...moment(),reason,elapsedMs});
    }
    const badgeDelays = {};
    function badgeDelay(reason,elapsedMs) {
      if (!['released','limit','cancelled'].includes(reason) || !safeCount(elapsedMs) || !Number.isInteger(elapsedMs)) return;
      spCount(badgeDelays,reason);
      badgeDelays.totalMs = Math.min(spMax,(badgeDelays.totalMs || 0)+elapsedMs);
      badgeDelays.maxMs = Math.max(badgeDelays.maxMs || 0,elapsedMs);
    }
    function slowAutomaticRead() {
      const current = Date.now();
      for (const sample of activeReads) {
        if (!sample.automatic || !['queue','account','mail'].includes(sample.step)) continue;
        const age = current-sample.at;
        if (age >= 1500 && age < sample.timeoutMs) return true;
      }
      return false;
    }
    function timingReport() {
      const copy = items => items.map(row=>({...row}));
      const totals = rows => Object.fromEntries(Object.entries(rows).map(([name,value])=>[name,{...value}]));
      return {scope:'currentTab',from:spFrom,until:Date.now(),limit:spLimit,
        pendingWaits:pendingWaits.map(({sample,start})=>({...sample,durationMs:lockElapsed(sample,start)})),
        polls:totals(pollTotals),locks:totals(lockTotals),references:totals(referenceTotals),mailDelays:{...delayTotals},badgeDelays:{...badgeDelays},
        ticks:copy(ticks),waits:copy(waits),delays:copy(delays),requests:copy(references),states:copy(states)};
    }
    function tpPage(url) {
      try {
        const target = new URL(url,ORIGIN);
        return target.origin===ORIGIN && target.pathname==='/index.php' ? target.searchParams.get('page') : null;
      } catch (_) { return null; }
    }
    function observeTransport(sample,timeoutMs) {
      const start = tick();
      sample.timeoutMs = safeCount(timeoutMs) && timeoutMs>0 ? Math.round(timeoutMs) : null;
      sample.firstSignalMs = sample.firstMs = sample.headersMs = sample.progressMs = sample.headerStatus = null;
      sample.last = 'none';
      let done = false;
      function signal() {
        if (!done && sample.firstSignalMs===null) sample.firstSignalMs = spElapsed(start);
      }
      function mark(phase) {
        if (done || sample[phase+'Ms']!==null) return;
        signal();
        sample[phase+'Ms'] = spElapsed(start);
        sample.last = phase;
      }
      function headers(status) {
        if (done || sample.headersMs!==null) return;
        mark('headers');
        sample.headerStatus = statusCode(status);
      }
      return {headers,events:{
        onloadstart:()=>mark('first'),
        onreadystatechange:e=>{
          if (done) return;
          signal();
          try { if (e?.readyState===2) headers(e.status); } catch (_) {}
        },
        onprogress:()=>mark('progress')
      }, finish(error,status,source) {
        if (done) return false;
        done = true;
        sample.end = Date.now();
        sample.endHidden = hiddenNow();
        sample.endLeader = leaderHint();
        sample.durationMs = spElapsed(start);
        sample.overshootMs = sample.timeoutMs===null ? null : Math.max(0,sample.durationMs-sample.timeoutMs);
        sample.httpStatus = statusCode(status);
        sample.outcome = source==='timer'||source==='transport' ? source : error ? errorKind(error) : 'ok';
        return true;
      }};
    }
    function referenceRead(channel,timeoutMs) {
      const sample = {...moment(),channel,transport:channel==='sms'?'gm':'fetch'};
      const probe = observeTransport(sample,timeoutMs);
      function complete(error,status,source) {
        if (!probe.finish(error,status,source)) return;
        const row = tally(referenceTotals,channel,sample);
        spCount(row,sample.outcome);
        row.maxDurationMs = Math.max(row.maxDurationMs || 0,sample.durationMs);
        keep(references,sample);
      }
      if (channel==='sms') return {events:probe.events,finish:(error,response,source)=>complete(error,response?.status ?? error?.status,source)};
      return {headers:probe.headers,finish:(error,source)=>complete(error,sample.headerStatus,source)};
    }
    function nativeRead(url,timeoutMs) {
      const page = tpPage(url);
      if (['get_comcenter_counters','get_comcenter_contents','get_kommunikation_log'].includes(page)) return referenceRead('messages',timeoutMs);
      if (['freevagter','update_vikar_synlighed_from_list'].includes(page)) return referenceRead('interest',timeoutMs);
    }
    function spSource(step) {
      if (!spSources.has(step)) spSources.set(step,{
        started:0, finished:0, ok:0, errors:0, timer:0, transport:0, hidden:0, hiddenErrors:0,
        hiddenTimeouts:0, post:0, peak:0,
        overlapStarts:0, overlapFinished:0, overlapTimeouts:0, overlapMail:0,
        confirmed:0, lastConfirmedAt:null, maxConfirmedGapMs:null, lastOkAt:null, maxOkGapMs:null,
        skipped:{}, durations:[]
      });
      return spSources.get(step);
    }
    function spSkip(step,reason) {
      if (spKnown(step) && ['inflight','follower','pending','retryAfter'].includes(reason)) spCount(spSource(step).skipped,reason);
    }
    function spGap(row,key,maxKey) {
      const at = Date.now();
      if (row[key] !== null && at >= row[key]) row[maxKey] = Math.min(spMax,Math.max(row[maxKey] || 0,at-row[key]));
      row[key] = at;
    }
    function spConfirmed(step,checkId) {
      if (!spKnown(step)) return;
      const row = spSource(step);
      spCount(row,'confirmed');
      spGap(row,'lastConfirmedAt','maxConfirmedGapMs');
      if (!Number.isInteger(checkId) || checkId<=0) return;
      // Only link validated work to the specific local check, never to an unrelated later response.
      for (let i=spRecent.length-1;i>=0;i--) {
        const reply = spRecent[i];
        if (reply.step!==step || reply.checkId!==checkId) continue;
        if (reply.outcome==='ok' && reply.confirmedAt==null && row.lastConfirmedAt>=reply.end) {
          reply.confirmedAt = row.lastConfirmedAt;
          reply.afterResponseMs = Math.min(spMax,reply.confirmedAt-reply.end);
        }
        break;
      }
    }
    function spWait(step) {
      const pause = spPauses.get(step);
      return pause ? Math.max(0,pause.until-Date.now()) : 0;
    }
    function spReport() {
      const sources = {};
      for (const [step,{durations,skipped,...counts}] of spSources) {
        const sorted = durations.slice().sort((a,b)=>a-b);
        const percentile = p => sorted[Math.ceil(sorted.length*p)-1] ?? null;
        sources[step] = {...counts, skipped:{...skipped}, waitMs:spWait(step), samples:sorted.length,
          medianMs:percentile(0.5), p95Ms:percentile(0.95)};
      }
      return {scope:'currentTab', from:spFrom, until:Date.now(), active:spActive, peak:spPeak, limit:spLimit,
        sources, recent:spRecent.map(row=>({...row}))};
    }
    function spStep(url,options) {
      if (spKnown(options.trace?.step)) return options.trace.step;
      if (spKnown(options.spStep)) return options.spStep;
      const path = url.pathname;
      if (path.includes('TemponizerCalls')) return 'queue';
      if (path.includes('TemponizerOverlevering')) return 'handover';
      if (path.endsWith('/currentuser')) return url.searchParams.get('$select') === 'Email' ? 'account' : 'handoverAccount';
      if (path.endsWith('/contextinfo')) return 'context';
      if (path.includes('/lists(guid') || path.includes('/sitegroups/')) return 'weekly';
      if (path.includes('TemponizerSettings')) {
        switch (url.searchParams.get('$filter')) {
          case "Title eq 'PushoverMailFeedV1'": return 'mail';
          case "Title eq 'PushoverSetup'": return 'pushSetup';
          case "Title eq 'IPnordicSetup'": return 'setup';
          case "Title eq 'OverleveringArkivV1'": return 'handoverMail';
          default: return 'settings';
        }
      }
      return 'other';
    }
    function spHeader(headers,name) {
      if (typeof headers !== 'string' || headers.length>32768) return null;
      const rows = headers.split(/\r?\n/).filter(h=>h.toLowerCase().startsWith(name+':'));
      if (rows.length!==1) return null;
      const value = rows[0].slice(name.length+1).trim();
      if (name==='retry-after' && value.endsWith(' GMT')) {
        const at = Date.parse(value);
        if (!Number.isFinite(at) || new Date(at).toUTCString()!==value) return null;
        const seconds = Math.ceil((at-Date.now())/1000);
        return safeCount(seconds) ? seconds : null;
      }
      return /^\d{1,7}$/.test(value) && safeCount(+value) ? +value : null;
    }
    function spRequest(options) {
      let url;
      try { url = new URL(options.url); } catch (_) { return; }
      const timeout = options.timeout || (typeof FETCH_TIMEOUT_MS==='number' ? FETCH_TIMEOUT_MS : null);
      if ((!options.method || options.method==='GET') && tpPage(url)==='showmy_settings') return referenceRead('sms',timeout);
      if (url.origin !== 'https://vipvikaraps.sharepoint.com' || !url.pathname.includes('/_api/')) return;
      const step = spStep(url,options);
      const method = !options.method || options.method === 'GET' ? 'GET' : options.method === 'POST' ? 'POST' : 'other';
      const automatic = method === 'GET' && options.spAuto === true;
      const wait = automatic && spWait(step);
      if (wait) {
        spSkip(step,'retryAfter');
        return {deferred:Object.assign(new Error('SP_RETRY_AFTER'),{
          status:spPauses.get(step).status,spDeferred:true,retryAfterMs:wait
        })};
      }
      const row = spSource(step);
      const sample = {...moment(),step,method,automatic:automatic && !options.spManual,concurrent:spActive,serverMs:null,retrySeconds:null,
        transport:'gm', dispatchMs:null};
      // A slow call can begin alone and only overlap a later call. Record both
      // directions locally, without retaining any URL, headers or identity.
      sample.overlap = spActive > 0;
      sample.withMail = false;
      if (spActive) spCount(row,'overlapStarts');
      for (const other of activeReads) {
        other.overlap = true;
        if (other.step==='mail') sample.withMail = true;
        if (step==='mail') other.withMail = true;
      }
      activeReads.add(sample);
      const probe = observeTransport(sample,timeout);
      const checkId = options.trace?.checkId;
      if (safeCount(checkId) && Number.isInteger(checkId) && checkId>0) sample.checkId = checkId;
      spCount(row,'started');
      if (sample.hidden) spCount(row,'hidden');
      if (method === 'POST') spCount(row,'post');
      spPeak = Math.max(spPeak,++spActive);
      row.peak = Math.max(row.peak,row.started-row.finished);
      let dispatchAt;
      return {step, automatic, events:probe.events,
        dispatch(alternate) {
          sample.transport = alternate===true ? 'gm-fetch' : 'gm';
          dispatchAt = tick();
        },
        dispatched() {
          if (sample.end===undefined && dispatchAt!==undefined) sample.dispatchMs = spElapsed(dispatchAt);
        },
        finish(error,response,source,signalAtTimeout) {
        const status = response?.status ?? error?.status;
        if (!probe.finish(error,status,source)) return;
        activeReads.delete(sample);
        spActive--;
        spCount(row,'finished');
        const timedOut = source==='timer' || source==='transport';
        if (timedOut) {
          spCount(row,source);
          // Timeout metadata is evidence of activity, not a received response.
          // No status, timestamp or header is inferred from this flag.
          sample.signalAtTimeout = signalAtTimeout === true ? true : null;
        }
        if (sample.overlap) spCount(row,'overlapFinished');
        if (sample.overlap && timedOut) spCount(row,'overlapTimeouts');
        if (sample.withMail) spCount(row,'overlapMail');
        if (error) {
          spCount(row,'errors');
          if (sample.hidden) spCount(row,'hiddenErrors');
          if (sample.hidden && timedOut) spCount(row,'hiddenTimeouts');
        }
        else {
          spCount(row,'ok');
          spGap(row,'lastOkAt','maxOkGapMs');
          row.durations.push(sample.durationMs);
          if (row.durations.length>spLimit) row.durations.shift();
        }
        if ([401,403,429,503].includes(status)) spCount(row,'http'+status);
        try {
          const headers = response?.responseHeaders;
          sample.serverMs = spHeader(headers,'sprequestduration');
          if (status===429 || status===503) {
            sample.retrySeconds = spHeader(headers,'retry-after');
            if (automatic && sample.retrySeconds && sample.retrySeconds*1000>spWait(step)) {
              spPauses.set(step,{status,until:Date.now()+sample.retrySeconds*1000});
            }
          }
        } catch (_) {}
        keep(spRecent,sample);
      }};
    }
    function sanitize(value) {
      if (!value || !scopes.has(value.scope) || !events.has(value.event) || !safeCount(value.sequence)) return null;
      if (!Number.isFinite(value.at) || value.at < Date.now() - maxAge || value.at > Date.now() + 60000) return null;
      const clean = { at: value.at, sequence: value.sequence, scope: value.scope, event: value.event };
      if (value.scope === 'authorization' && typeof value.annualStop === 'string' && Object.hasOwn(annualStops,value.annualStop)) clean.annualStop = value.annualStop;
      if (outcomes.has(value.outcome)) clean.outcome = value.outcome;
      if (typeof value.measurement === 'string' && Object.prototype.hasOwnProperty.call(measurementLabels, value.measurement)) clean.measurement = value.measurement;
      if (['phone','mail','network','worker'].includes(value.scope)) {
        if (typeof value.step === 'string' && Object.hasOwn(steps,value.step)) clean.step = value.step;
        if (safeCount(value.checkId) && Number.isInteger(value.checkId) && value.checkId > 0) clean.checkId = value.checkId;
        if (clean.step && clean.outcome === 'timeout' && typeof value.timeoutSource === 'string' && Object.hasOwn(timeoutSources,value.timeoutSource)) {
          clean.timeoutSource = value.timeoutSource;
          if (value.timeoutSource === 'timer' && safeCount(value.timerLagMs)) clean.timerLagMs = Math.round(value.timerLagMs);
        }
      }
      for (const key of numbers) if (safeCount(value[key])) clean[key] = Math.round(value[key]);
      return clean;
    }
    function record(scope, event, data = {}, important = false) {
      try {
        if (!ready) return;
        eventJournal.observe(scope,event,data);
        if (!important && !active()) return;
        const clean = sanitize({ ...data, at:Date.now(), sequence:++operation, scope, event });
        if (!clean) return;
        entries = entries.filter(row => row.at >= Date.now() - maxAge).slice(-(maxEntries - 1));
        entries.push(clean);
        dirty = true;
        if (!flushTimer && !storageFailed) flushTimer = setTimeout(flush, 15000);
      } catch (_) {}
    }
    function readLogs() {
      const logs = [];
      try {
        for (const key of Object.keys(localStorage)) {
          if (!key.startsWith(prefix)) continue;
          try {
            const raw = localStorage.getItem(key) || '';
            if (raw.length > maxBytes) continue;
            const saved = JSON.parse(raw);
            if (!Number.isFinite(saved.writtenAt) || saved.writtenAt < Date.now() - maxAge || saved.writtenAt > Date.now() + 60000) continue;
            if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(saved.version) || !Array.isArray(saved.entries)) continue;
            logs.push({ key, writtenAt:saved.writtenAt, version:saved.version, entries:saved.entries.slice(-maxEntries).map(sanitize).filter(Boolean) });
          } catch (_) {}
        }
      } catch (_) { storageFailed = true; }
      return logs.sort((a,b) => b.writtenAt - a.writtenAt).slice(0, maxLogs);
    }
    function flush() {
      if (flushTimer) clearTimeout(flushTimer);
      flushTimer = null;
      if (!dirty || storageFailed) return;
      try {
        entries = entries.filter(row => row.at >= Date.now() - maxAge).slice(-maxEntries);
        let raw = JSON.stringify({ version:TP_VERSION, writtenAt:Date.now(), entries });
        while (raw.length * 2 > maxBytes && entries.length) {
          entries.shift(); raw = JSON.stringify({ version:TP_VERSION, writtenAt:Date.now(), entries });
        }
        const key = prefix + TAB_ID;
        localStorage.setItem(key, raw);
        if (Date.now() - lastPruneAt >= 60000) {
          const keep = new Set([key, ...readLogs().filter(log => log.key !== key).slice(0, maxLogs - 1).map(log => log.key)]);
          for (const oldKey of Object.keys(localStorage)) if (oldKey.startsWith(prefix) && !keep.has(oldKey)) localStorage.removeItem(oldKey);
          lastPruneAt = Date.now();
        }
        dirty = false;
      } catch (_) { storageFailed = true; paint(); }
    }
    function report() {
      flush();
      const logs = readLogs().filter(log => log.key !== prefix + TAB_ID).slice(0, maxLogs - 1);
      logs.unshift({ version:TP_VERSION, entries:entries.filter(row => row.at >= Date.now() - maxAge), writtenAt:Date.now() });
      return { schema:1, version:TP_VERSION, generatedAt:new Date().toISOString(), detailed:active(), storageAvailable:!storageFailed,
        sharePoint:spReport(),timing:timingReport(),
        limits:{ maxEntriesPerRuntime:maxEntries, maxRuntimes:maxLogs, retentionHours:24 },
        runtimes:logs.map((log,index) => ({ runtime:index + 1, version:log.version, entries:log.entries.map(sanitize).filter(Boolean) })) };
    }
    function paint() {
      try {
        const checkbox = document.getElementById('tpDiagDetail');
        if (checkbox) checkbox.checked = active();
        const status = document.getElementById('tpDiagStatus');
        const text = storageFailed ? 'Kun denne side: lokal lagring fejlede' : active()
          ? 'Detaljer til ' + new Date(detailedUntil).toLocaleTimeString('da-DK', {hour:'2-digit',minute:'2-digit'}) : 'Basislog aktiv';
        if (status && status.textContent !== text) status.textContent = text;
      } catch (_) {}
    }
    function configure(until) {
      if (expiryTimer) clearTimeout(expiryTimer);
      if (lagTimer) clearInterval(lagTimer);
      detailedUntil = Number.isFinite(until) && until > Date.now() ? Math.min(until, Date.now() + 900000) : 0;
      expiryTimer = null; lagTimer = null;
      if (active()) {
        expiryTimer = setTimeout(() => { configure(0); record('runtime','detail',{outcome:'disabled'},true); }, detailedUntil - Date.now());
        let previous = tick(), wasHidden = document.hidden;
        lagTimer = setInterval(() => {
          const current = tick();
          if (!wasHidden && !document.hidden && current - previous > 6000) record('runtime','lag',{durationMs:current - previous - 5000},true);
          previous = current; wasHidden = document.hidden;
        }, 5000);
      }
      paint();
    }
    function detail(enabled) {
      configure(enabled ? Date.now() + 900000 : 0);
      try { localStorage.setItem(controlKey, String(detailedUntil)); } catch (_) { storageFailed = true; }
      record('runtime','detail',{outcome:enabled ? 'enabled' : 'disabled'},true);
      paint();
    }
    function errorKind(error) {
      if (error?.status === 401 || error?.status === 403 || /^(TP_LOGIN_REQUIRED|SP_LOGIN_REQUIRED)$/.test(error?.message || '')) return 'login';
      if (/timeout/i.test(error?.message || '')) return 'timeout';
      if (error?.status || /^HTTP \d{3}$/.test(error?.message || '')) return 'http';
      if (error?.name === 'TypeError') return 'network';
      return 'failed';
    }
    function begin(scope, slowMs = 1000, measurement = 'operation', trace) {
      const started = tick();
      const id = ++operation;
      record(scope,'start',{operation:id, measurement, step:trace?.step, checkId:trace?.checkId});
      let finished = false;
      return (error = null, data = {}) => {
        if (finished) return;
        finished = true;
        const durationMs = tick() - started;
        if (trace?.step && data.timeoutSource === 'timer') {
          data = {...data,timerLagMs:Math.min(3600000,Math.max(0,durationMs-trace.timeoutMs))};
        }
        const sampleKey = scope + ':' + (typeof measurement === 'string' && Object.prototype.hasOwnProperty.call(measurementLabels, measurement) ? measurement : 'unknown');
        const sample = ['messages','interest','phone','mail','push'].includes(scope) && Date.now() - (sampledAt.get(sampleKey) || 0) >= 60000;
        if (sample) sampledAt.set(sampleKey,Date.now());
        record(scope,error ? 'error' : durationMs >= slowMs ? 'slow' : 'finish',
          { ...data, step:trace?.step, checkId:trace?.checkId, operation:id, durationMs, measurement, outcome:error ? errorKind(error) : 'ok' }, !!error || durationMs >= slowMs || sample);
      };
    }
    function requestScope(url) {
      try {
        const parsed = new URL(url, ORIGIN);
        if (parsed.hostname === 'api.pushover.net') return 'push';
        if (parsed.hostname === 'autregwebservice.stps.dk') return 'authorization';
        if (parsed.hostname === 'vipvikaraps.sharepoint.com') {
          if (parsed.pathname.includes('TemponizerCalls')) return 'phone';
          if (parsed.pathname.includes('TemponizerSettings')) return 'mail';
          // The shared site hosts several independent lists. A response alone confirms no mail check.
          return 'network';
        }
        const page = parsed.searchParams.get('page') || '';
        if (/^get_comcenter_/.test(page) || page === 'get_kommunikation_log') return 'messages';
        if (['freevagter','update_vikar_synlighed_from_list'].includes(page)) return 'interest';
        if (page === 'showmy_settings') return 'sms';
        if (page === 'showvikaroplysninger') return 'worker';
      } catch (_) {}
      return 'network';
    }
    function leadership(value) {
      observeLeader(value);
      if (value === lastLeader) return;
      lastLeader = value;
      record('runtime','leader',{outcome:value ? 'leader' : 'follower'},true);
    }
    function show() {
      document.getElementById('tpDiagDialog')?.remove();
      const dialog = document.createElement('dialog');
      dialog.id = 'tpDiagDialog';
      dialog.setAttribute('aria-label','Diagnose');
      dialog.style.cssText = 'box-sizing:border-box;width:520px;max-width:calc(100vw - 24px);max-height:75vh;overflow:auto;padding:14px;border:1px solid #bcc4ca;border-radius:4px;background:#fff;color:#20272b;font:12px/1.5 Arial,sans-serif;letter-spacing:0';
      const heading = document.createElement('strong'); heading.textContent = 'Diagnose';
      const close = document.createElement('button'); close.textContent = '\u00d7'; close.type = 'button'; close.setAttribute('aria-label','Luk');
      close.style.cssText = 'float:right;width:28px;height:28px'; close.addEventListener('click',()=>dialog.close());
      dialog.append(close,heading);
      settingsHeader(dialog,'pulse');
      const rows = report().runtimes.flatMap(log => log.entries.map(row => ({...row,runtime:log.runtime}))).sort((a,b)=>b.at - a.at).slice(0,30);
      const list = document.createElement('div');
      list.setAttribute('role','table');
      list.setAttribute('aria-label','Seneste målinger');
      settingsRow(list,['Tid','Fane','Område','Måling','Resultat','Varighed'],true);
      for (const row of rows) {
        settingsRow(list,[
          new Date(row.at).toLocaleTimeString('da-DK'),'#'+row.runtime,labels[row.scope],
          (row.step ? steps[row.step] : row.measurement ? measurementLabels[row.measurement] : '–') +
            (row.checkId ? ' · #' + row.checkId : ''),
          row.annualStop ? annualStops[row.annualStop] : eventLabels[row.event] + (row.outcome ? ' / ' + outcomeLabels[row.outcome] : '') + (row.count != null ? ' · antal: ' + row.count : '') +
            (row.timeoutSource ? ' · ' + timeoutSources[row.timeoutSource] : '') +
            (row.timerLagMs != null ? ' · timer +' + row.timerLagMs + ' ms' : ''),
          row.durationMs != null ? row.durationMs + ' ms' : '–'
        ]);
      }
      const footer=document.createElement('footer');
      footer.textContent=rows.length?'Seneste målinger i denne browserprofil':'Ingen registrerede hændelser';
      dialog.append(list,footer); document.body.appendChild(dialog); dialog.addEventListener('close',()=>dialog.remove(),{once:true}); dialog.showModal();
    }
    async function download() {
      const history = await eventJournal.report();
      const blob = new Blob([JSON.stringify({...report(),history},null,2)],{type:'application/json'});
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = url; link.download = 'tp-diagnose-' + new Date().toISOString().replace(/[:.]/g,'-') + '.json';
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    function init() {
      if (ready) return;
      ready = true;
      eventJournal.init();
      const style=document.createElement('style');
      style.textContent='.tp-diagnostic-button{padding:6px 8px;border:1px solid #b9c0c4;border-radius:3px;background:#fff;color:#273036;font:12px Arial,sans-serif;cursor:pointer}.tp-diagnostic-button:hover:not(:disabled){background:#f0f6f8;border-color:#287ca5}.tp-diagnostic-button:disabled{opacity:.6;cursor:wait}';
      (document.head || document.documentElement).appendChild(style);
      try { configure(Number(localStorage.getItem(controlKey))); } catch (_) { storageFailed = true; }
      record('runtime','start',{},true);
      document.addEventListener('visibilitychange',()=>{
        keep(states,{...moment(),event:'visibility'});
        record('runtime','visibility',{outcome:document.hidden?'hidden':'visible'},true);
      });
      window.addEventListener('pagehide',flush);
      window.addEventListener('storage',event=>{if(event.key===controlKey) configure(Number(event.newValue));});
    }
    return { init, record, begin, nextCheck, detail, active, report, show, download, paint, leadership, requestScope, errorKind, flush,
      spRequest, spSkip, spWait, spConfirmed, pollTick, lockTiming, mailDelay, slowAutomaticRead, badgeDelay, nativeRead };
  }
  /** @typedef {{label: string, blocked: boolean}} RuntimeFailure */
  /** @typedef {{record: function(string): void, changed: function(): void}} RuntimeHooks */
  const runtimeFeatures = Object.freeze({
    weeklyReport:'Ugerapport',
    diagnostics:'Diagnose', receiver:'Opkaldsmodtagelse', migration:'Personlige indstillinger',
    broadcast:'Notifikationsvisning', outgoing:'Udgaaende opkald', panel:'Notifikationspanel',
    links:'Profilgenveje', authorization:'Autorisation', annualAuthorization:'Autorisation, aarskontrol', cpr:'CPR-kontrol', hover:'Vikaroverblik', profileCompletion:'Show-up score',
    quick:'Telefonregistrering', sharing:'Diagnosedeling',
    storage:'Browserlager', leadership:'Faneansvar', messages:'Beskedkontrol',
    interest:'Interessekontrol', phone:'Opkaldskontrol', mail:'Mailkontrol', push:'Pushover'
  });

  // Bounded feature names and callbacks only; no DOM or personal payloads in this supervisor.
  /** @param {RuntimeHooks} hooks */
  function createRuntimeSupervisor(hooks) {
    const errors = new Set();
    const known = name => Object.hasOwn(runtimeFeatures, name);
    function changed() { try { hooks.changed(); } catch (_) {} }
    function fail(name) {
      if (!known(name) || errors.has(name)) return;
      errors.add(name);
      try { hooks.record(name); } catch (_) {}
      changed();
    }
    function recovered(name) {
      // A later unrelated write cannot prove that previously lost durable state was recovered.
      if (name !== 'storage' && errors.delete(name)) changed();
    }
    function run(name, task) {
      if (!known(name)) throw new Error('Unknown runtime feature');
      try {
        const result = task();
        if (result && typeof result.then === 'function') {
          return Promise.resolve(result).then(value => { recovered(name); return value; }, () => { fail(name); });
        }
        recovered(name);
        return result;
      } catch (_) { fail(name); }
    }
    return Object.freeze({run, fail, canNotify:() => !errors.has('storage'),
      failures:() => [...errors].map(name => ({label:runtimeFeatures[name], blocked:name === 'storage'}))});
  }

  const runtimeGuard = createRuntimeSupervisor({
    record:() => {
      diagnostics.record('runtime','error',{outcome:'failed'},true);
      eventJournal.record('runtime','start','failed');
    },
    changed:() => { paintRuntimeWarning(); paintPollingHealth(); }
  });

  function criticalRuntimeFailures() {
    const critical = [runtimeFeatures.panel, runtimeFeatures.broadcast, runtimeFeatures.leadership,
      runtimeFeatures.messages, runtimeFeatures.interest, runtimeFeatures.phone, runtimeFeatures.receiver,
      runtimeFeatures.mail, runtimeFeatures.push];
    return runtimeGuard.failures().filter(item => item.blocked || critical.includes(item.label));
  }

  function paintRuntimeWarning() {
    const failures = criticalRuntimeFailures();
    let warning = document.getElementById('tpRuntimeWarning');
    if (!failures.length) { warning?.remove(); return; }
    const parent = document.getElementById('tpPanelBody');
    if (!warning) {
      warning = document.createElement('div'); warning.id = 'tpRuntimeWarning';
      warning.setAttribute('role','alert');
    }
    warning.style.cssText = 'box-sizing:border-box;max-width:240px;padding:8px;color:#a12626;background:#fff;font:11px/1.4 sans-serif;overflow-wrap:anywhere';
    if (!parent) warning.style.cssText += ';position:fixed;right:8px;bottom:12px;z-index:2147483646;border:1px solid #a12626';
    const container = parent || document.body;
    if (container && warning.parentNode !== container) container.appendChild(warning);
    const text = failures.some(item => item.blocked)
      ? 'Notifikationer er sat på pause: browserlageret virker ikke. Genindlæs siden.'
      : failures.map(item => item.label).join(', ') + ' fejlede. Genindlæs siden.';
    if (warning.textContent !== text) warning.textContent = text;
  }

  function assertRuntimeStorage() {
    const key = 'tpStorageProbe_' + TAB_ID;
    try {
      localStorage.setItem(key, '1');
      if (localStorage.getItem(key) !== '1') throw new Error('Storage unavailable');
      return true;
    } finally { localStorage.removeItem(key); }
  }
  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function now() {
    return Date.now();
  }

  function normalizeText(value) {
    return String(value ?? '')
      .replace(/\u00a0/g, ' ')
      .replace(/[\t\r\n ]+/g, ' ')
      .trim();
  }

  function truncateText(value, maxLength) {
    const text = normalizeText(value);
    if (text.length <= maxLength) return text;
    if (maxLength <= 0) return '';
    const end = maxLength === 1 ? 1 : maxLength - 1;
    // Length limits are in UTF-16 units. Do not leave half of a surrogate pair.
    const boundary = /[\uD800-\uDBFF]/.test(text[end-1]) ? end - 1 : end;
    return text.slice(0, boundary).trimEnd() + (maxLength === 1 && boundary ? '' : '…');
  }

  function clampInteger(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
  }

  function parseNullableCount(value) {
    if (value === null || value === undefined) return null;
    if (typeof value === 'string' && value.trim() === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  }

  function parseMessageCounters(payload) {
    const data = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    const read = key => {
      if (!Object.prototype.hasOwnProperty.call(data, key)) return null;
      const value = data[key];
      // Temponizer's counter endpoint uses an empty string for a zero badge.
      if (value === '') return 0;
      const count = typeof value === 'number' || typeof value === 'string' ? parseNullableCount(value) : null;
      return count !== null && Number.isSafeInteger(Number(value)) ? count : null;
    };
    return {
      vagt: read('vagt_unread'),
      generel: read('generel_unread'),
      brugere: read('brugere_unread')
    };
  }

  function compareVersions(left, right) {
    const a = String(left || '').split('.').map(part => parseInt(part, 10) || 0);
    const b = String(right || '').split('.').map(part => parseInt(part, 10) || 0);
    const length = Math.max(a.length, b.length);
    for (let i = 0; i < length; i += 1) {
      const diff = (a[i] || 0) - (b[i] || 0);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    }
    return 0;
  }

  function parseHtml(html) {
    // Network readers pass the document already checked for a login page.
    // Keep accepting text from frames and parser fixtures without caching it.
    if (html?.nodeType === 9 && typeof html.querySelector === 'function') return html;
    const finish = diagnostics.begin('html', 100, 'processing');
    let parseError = null;
    try { return new DOMParser().parseFromString(String(html || ''), 'text/html'); }
    catch (error) {parseError=error;throw error;}
    finally { finish(parseError); }
  }

  function parseLabelCount(value, zeroWhenUnnumbered = false) {
    const text = normalizeText(value);
    const match = text.match(/\((\d+|\d{1,3}(?:\.\d{3})+)\)$/);
    if (match) {
      const count = Number(match[1].replace(/\./g, ''));
      return Number.isSafeInteger(count) ? count : null;
    }
    const knownEmptyLabel = /^(?:afholdte - (?:ikke godkendt|godkendt)|løn udbetalt|klager|blokeringer)$/i.test(text);
    return zeroWhenUnnumbered && knownEmptyLabel ? 0 : null;
  }

  function formatDanishDate(date) {
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return '';
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    return `${day}.${month}.${date.getFullYear()}`;
  }

  function getWorkerHoverDateRange(referenceDate = new Date()) {
    const end = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate() - 1);
    const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 89);
    return {
      start,
      end,
      startText: formatDanishDate(start),
      endText: formatDanishDate(end)
    };
  }

  function parseDanishDate(value) {
    const match = normalizeText(value).match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/);
    if (!match) return null;
    const date = new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
    return Number.isFinite(date.getTime()) ? date : null;
  }

  function normalizePhoneNumber(value) {
    const phonePart = String(value || '').split('*', 1)[0];
    let digits = phonePart.replace(/\D/g, '');
    if (digits.startsWith('0045') && digits.length >= 12) digits = digits.slice(4);
    else if (digits.startsWith('45') && digits.length === 10) digits = digits.slice(2);
    return digits.length === 8 ? digits : '';
  }

  function hasIncomingQueueSuffix(value) {
    return /\*\s*1500(?:\D|$)/.test(String(value || ''));
  }

  function pruneRecentOutgoingCalls(entries, referenceTime = now()) {
    return (Array.isArray(entries) ? entries : [])
      .map(entry => ({
        phone: normalizePhoneNumber(entry?.phone),
        ts: clampInteger(entry?.ts, 0)
      }))
      .filter(entry => entry.phone && referenceTime - entry.ts >= 0 && referenceTime - entry.ts <= OUTGOING_CALL_SUPPRESS_MS)
      .slice(-12);
  }

  function rememberOutgoingCall(phone, referenceTime = now()) {
    const normalized = normalizePhoneNumber(phone);
    if (!normalized) return false;
    const entries = pruneRecentOutgoingCalls(loadJson(OUTGOING_CALL_RECENT_KEY, []), referenceTime);
    entries.push({ phone: normalized, ts: referenceTime });
    saveJson(OUTGOING_CALL_RECENT_KEY, entries.slice(-12));
    return true;
  }

  async function consumeRecentOutgoingCall(phone, referenceTime = now()) {
    const normalized = normalizePhoneNumber(phone);
    if (!normalized) return false;
    return withCrossTabProcessLock('outgoing-call', () => {
      const entries = pruneRecentOutgoingCalls(loadJson(OUTGOING_CALL_RECENT_KEY, []), referenceTime);
      const index = entries.findIndex(entry => entry.phone === normalized);
      const matched = index >= 0;
      if (matched) entries.splice(index, 1);
      saveJson(OUTGOING_CALL_RECENT_KEY, entries);
      return matched;
    });
  }

  function initOutgoingCallTracking() {
    document.addEventListener('click', event => {
      const target = event.target?.closest?.('a[href^="tel:"],a[href^="callto:"]') || null;
      if (!target) return;
      rememberOutgoingCall(target.getAttribute('href') || target.textContent || '');
    }, true);
  }

  function formatPhoneNumber(value) {
    const phone = normalizePhoneNumber(value);
    return phone ? phone.replace(/(\d{2})(?=\d)/g, '$1 ').trim() : '';
  }

  function getIncomingCallNumberFromHash(hash = globalThis.location?.hash || '') {
    const value = String(hash || '');
    if (!value.toLocaleLowerCase('da').startsWith(INCOMING_CALL_HASH_PREFIX)) return '';
    try {
      return normalizePhoneNumber(decodeURIComponent(value.slice(INCOMING_CALL_HASH_PREFIX.length)));
    } catch (_) {
      return normalizePhoneNumber(value.slice(INCOMING_CALL_HASH_PREFIX.length));
    }
  }

  function parseIncomingCallSearchHTML(html, expectedPhone = '') {
    const phone = normalizePhoneNumber(expectedPhone);
    if (!phone) return [];
    const doc = parseHtml(html);
    const matches = [];
    const seen = new Set();
    const emptyText = 'Der blev ikke fundet nogen vikarer';
    const workerTables = Array.from(doc.querySelectorAll('table')).filter(table => {
      const headers = Array.from(table.querySelectorAll('th')).map(th => normalizeText(th.textContent));
      return headers.join('|') === 'Nr|Navn|Postnummer/by|Telefon|Uddannelse';
    });
    let recognized = false;
    for (const table of workerTables) {
      const rows = Array.from(table.rows).filter(row => !row.querySelector('th'));
      if (!rows.length) throw new Error('Telefonopslag er ufuldstændigt');
      const emptyRows = rows.filter(row => normalizeText(row.textContent) === emptyText && row.cells.length === 1 && row.cells[0].colSpan === 5);
      if (emptyRows.length) {
        if (rows.length !== 1) throw new Error('Modstridende telefonopslag');
        recognized = true;
      } else if (rows.some(row => !row.querySelector('a[href*="page=showvikaroplysninger"][href*="vikar_id="]'))) {
        throw new Error('Telefonopslag er ufuldstændigt');
      }
    }
    const workerRows = Array.from(doc.querySelectorAll('tr')).filter(row => row.querySelector('a[href*="page=showvikaroplysninger"][href*="vikar_id="]'));
    for (const row of workerRows) {
      const phoneLinks = Array.from(row.querySelectorAll('a[href^="tel:"], a[href^="callto:"]'));
      const phones = phoneLinks.map(link => normalizePhoneNumber(link.getAttribute('href') || link.textContent)).filter(Boolean);
      const profileLinks = Array.from(row.querySelectorAll('a[href*="page=showvikaroplysninger"][href*="vikar_id="]'));
      const identities = profileLinks.map(link => {
        const url = new URL(link.getAttribute('href'), location.href);
        const id = url.searchParams.get('vikar_id');
        if (url.origin !== location.origin || url.searchParams.get('page') !== 'showvikaroplysninger'
          || url.searchParams.getAll('vikar_id').length !== 1 || !/^\d+$/.test(id || '')) {
          throw new Error('Ugyldig identitet i telefonopslag');
        }
        return id;
      });
      const workerId = identities[0];
      if (identities.some(id => id !== workerId)) throw new Error('Modstridende identitet i telefonopslag');
      const nameLink = profileLinks.find(link => normalizeText(link.textContent) && !/^\d+$/.test(normalizeText(link.textContent)));
      const name = normalizeText(nameLink?.textContent);
      if (!workerId || !name || !phones.length) throw new Error('Telefonopslag er ufuldstændigt');
      recognized = true;
      if (!phones.includes(phone) || seen.has(workerId)) continue;
      seen.add(workerId);
      matches.push({ workerId, name, phone, profileUrl: buildWorkerProfileURL(workerId) });
    }
    if (!recognized || doc.querySelector('#login-form, form[action*="login"]')) throw new Error('Telefonopslag kunne ikke kontrolleres');
    return matches;
  }

  function workerProfileIdsMatch(root, workerId) {
    for (const id of root.querySelectorAll('input[name="vikar_id"],input#vikar_id')) {
      if (id.value !== String(workerId)) return false;
    }
    return true;
  }

  function parseWorkerProfileDocument(html, workerId) {
    const doc = parseHtml(html);
    if (doc.querySelector('#login-form, #password, form[action*="login"]')) throw new Error('Vikarprofil kunne ikke kontrolleres');
    if (workerId != null && !workerProfileIdsMatch(doc, workerId)) throw new Error('Vikarprofilens id stemmer ikke');
    return doc;
  }

  function parseWorkerProfileHTML(html, workerId) {
    const doc = parseWorkerProfileDocument(html, workerId);
    const completedTabs = [
      doc.querySelector('#afholdtikkegodkendt_link'),
      doc.querySelector('#afholdtgodkendt_link'),
      doc.querySelector('#loenudbetalt_link')
    ];
    const completedCounts = completedTabs.map(tab => tab ? parseLabelCount(tab.textContent, true) : null);
    const complaintTab = doc.querySelector('#klager_link');
    return {
      historyCounts: workerHistoryCounts(doc, [...WORKER_COMPLETED_TYPES, ...WORKER_CANCELLED_TYPES]),
      totalCompletedShifts: completedCounts.every(Number.isSafeInteger) && Number.isSafeInteger(completedCounts.reduce((sum, count) => sum + count, 0))
        ? completedCounts.reduce((sum, count) => sum + count, 0)
        : null,
      complaints: complaintTab ? parseLabelCount(complaintTab.textContent, true) : null
    };
  }

  const WORKER_COMPLETED_TYPES = ['afholdtikkegodkendt', 'afholdtgodkendt', 'loenudbetalt'];
  const WORKER_CANCELLED_TYPES = ['annullerede', 'annulleredeloenudbetalt'];

  function workerHistoryCounts(doc, types) {
    return Object.fromEntries(types.map(type => {
      const tabs = doc.querySelectorAll('#' + type + '_link');
      return [type, tabs.length === 1 ? parseLabelCount(tabs[0].textContent) : null];
    }));
  }

  function parseWorkerCompletedCounts(html, workerId) {
    return workerHistoryCounts(parseWorkerProfileDocument(html, workerId), WORKER_COMPLETED_TYPES);
  }

  function readWorkerCustomerNumber(doc = document) {
    const values = new Set();
    for (const cell of doc.querySelectorAll('#themaincontent td.vagtinfo_key')) {
      if (!/^kunde nr\s*:?$/i.test(normalizeText(cell.textContent))) continue;
      const value = normalizeText(cell.nextElementSibling?.textContent);
      if (/^\d+$/.test(value)) values.add(value);
    }
    return values.size === 1 ? [...values][0] : '';
  }

  function parseWorkerCompletedPage(html, type) {
    if (!WORKER_COMPLETED_TYPES.includes(type)) throw new Error('Ukendt vagtgruppe');
    return parseWorkerHistoryPage(html, type);
  }

  function parseWorkerHistoryPage(html, type) {
    const cancelled = WORKER_CANCELLED_TYPES.includes(type);
    const doc = parseHtml(html);
    if (doc.querySelector('#login-form, #password, form[action*="login"]')) throw new Error('Vagthistorik kunne ikke kontrolleres');
    if (cancelled && !doc.querySelector('tr[id^="vagtrow_"], [onclick*="switchpage"]')) {
      const empty = doc.querySelector('table.vagtlist');
      const labels = Array.from(empty?.rows[0]?.cells || [], cell=>normalizeText(cell.textContent));
      if (doc.querySelectorAll('table').length === 1 && empty?.rows.length === 2 &&
          labels.join('|') === 'Dato|Tidsrum|Timer|Uddannelse|Vikar|Kunde' &&
          empty.rows[1].cells.length === 1 && normalizeText(empty.rows[1].textContent) === 'Ingen vagter fundet') {
        return {rows:[], offsets:[]};
      }
      if (!doc.querySelector('table') && /^ingen (?:annullerede )?vagter(?: fundet)?[.!]?$/i.test(normalizeText(doc.body?.textContent))) {
        return {rows:[], offsets:[]};
      }
    }
    const tables = Array.from(doc.querySelectorAll('table')).filter(element => {
      const headers = Array.from(element.querySelectorAll('th')).map(th => normalizeText(th.textContent));
      return headers.includes('Vagt ID') && headers.includes('Kunde nr');
    });
    if (tables.length !== 1) throw new Error('Vagthistorik kunne ikke kontrolleres');
    const table = tables[0];
    const headers = Array.from(table.querySelectorAll('th')).map(th => normalizeText(th.textContent));
    const idIndex = headers.indexOf('Vagt ID');
    const customerIndex = headers.indexOf('Kunde nr');
    const dateIndex = headers.indexOf('Dato');
    const timeIndex = headers.indexOf('Tidsrum');
    if (customerIndex < 0 || dateIndex < 0 || timeIndex < 0) throw new Error('Ufuldstændig vagthistorik');
    const rows = [];
    for (const row of table.querySelectorAll('tr[id^="vagtrow_"]')) {
      const id = row.id.match(/^vagtrow_booket_(\d+)$/)?.[1];
      if (!id || id === '0' || id !== normalizeText(row.cells[idIndex]?.textContent)) throw new Error('Vagt-id kunne ikke kontrolleres');
      const customer = normalizeText(row.cells[customerIndex]?.textContent);
      const dateText = normalizeText(row.cells[dateIndex]?.textContent);
      const date = parseDanishDate(dateText);
      const dateParts = dateText.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/);
      const time = normalizeText(row.cells[timeIndex]?.textContent).match(/^(\d{2}):(\d{2})\s*-\s*(\d{2}):(\d{2})$/);
      if (!/^\d+$/.test(customer) || !date || !dateParts || date.getDate() !== Number(dateParts[1]) ||
          date.getMonth() + 1 !== Number(dateParts[2]) || date.getFullYear() !== Number(dateParts[3]) ||
          !time || Number(time[1]) > 23 || Number(time[3]) > 23 || Number(time[2]) > 59 || Number(time[4]) > 59) {
        throw new Error('Ufuldstændig vagthistorik');
      }
      const end = new Date(date);
      end.setHours(Number(time[3]), Number(time[4]), 0, 0);
      if (time[3] + time[4] <= time[1] + time[2]) end.setDate(end.getDate() + 1);
      const color = cancelled ? workerCancellationColor(row.cells[idIndex - 1]) : null;
      rows.push({id, customer, color, start:time[1]+time[2], end:end.getTime()});
    }
    const offsets = new Set();
    for (const element of doc.querySelectorAll('[onclick*="switchpage"]')) {
      const match = element.getAttribute('onclick').match(/switchpage\(\s*['"]([a-z]+)['"]\s*,\s*(\d+)\s*\)/);
      if (!match || match[1] !== type) throw new Error('Ukendt paginering');
      offsets.add(Number(match[2]));
    }
    if (cancelled && !rows.length && !Array.from(table.rows).some(row=>row.cells.length===1 &&
        /^ingen (?:annullerede )?vagter(?: fundet)?[.!]?$/i.test(normalizeText(row.textContent)))) {
      throw new Error('Ubekræftet tom vagtliste');
    }
    return {rows, offsets: [...offsets]};
  }

  function parseWorkerStatsHTML(html) {
    const doc = parseHtml(html);
    const values = new Map();
    for (const row of doc.querySelectorAll('tr')) {
      const cells = Array.from(row.cells || []);
      for (let index = 0; index < cells.length; index += 2) {
        const label = normalizeText(cells[index].textContent).replace(/:\s*$/, '').toLocaleLowerCase('da');
        if (label !== 'antal vagter' && label !== 'antal sygevagter') continue;
        const rawValue = normalizeText(cells[index + 1]?.textContent);
        const count = /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(rawValue) ? Number(rawValue.replace(/\./g, '')) : null;
        const conflict = values.has(label) && values.get(label) !== count;
        values.set(label, !conflict && Number.isSafeInteger(count) ? count : null);
      }
    }
    return {
      completedShifts: values.get('antal vagter') ?? null,
      sickShifts: values.get('antal sygevagter') ?? null
    };
  }

  function parseWorkerCancellationHTML(html, range = {}) {
    const doc = parseHtml(html);
    const startTime = range.start instanceof Date ? range.start.getTime() : -Infinity;
    const endTime = range.end instanceof Date ? range.end.getTime() : Infinity;
    const recordsById = new Map();
    const rows = Array.from(doc.querySelectorAll('tr[id^="vagtrow_"]'));
    let complete = true;

    for (const row of rows) {
      const date = parseDanishDate(row.textContent);
      const parts = normalizeText(row.textContent).match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/);
      if (!date || !parts || date.getDate() !== Number(parts[1]) || date.getMonth() + 1 !== Number(parts[2]) || date.getFullYear() !== Number(parts[3])) {
        complete = false;
        continue;
      }
      const id = row.id.match(/^vagtrow_(?:booket_)?(\d+)$/)?.[1];
      const marker = row.querySelector('span[style*="background-color"]');
      const color = (marker?.getAttribute('style')?.match(/#[0-9a-f]{6}/i)?.[0] || '').toLowerCase();
      const relevant = date.getTime() >= startTime && date.getTime() <= endTime;
      if (!id || !color) {
        if (relevant) complete = false;
        continue;
      }
      const previous = recordsById.get(id);
      if (previous && (previous.date.getTime() !== date.getTime() || previous.color !== color)) complete = false;
      recordsById.set(id, { id, date, color });
    }

    const records = [...recordsById.values()];
    const inRange = records.filter(record => {
      const time = record.date.getTime();
      return time >= startTime && time <= endTime;
    });
    const offsets = Array.from(doc.querySelectorAll('[onclick*="switchpage"]'))
      .map(element => element.getAttribute('onclick')?.match(/switchpage\(\s*['"]annullerede['"]\s*,\s*(\d+)/i)?.[1])
      .filter(Boolean)
      .map(Number);
    const oldestTime = records.length
      ? Math.min(...records.map(record => record.date.getTime()))
      : null;

    return {
      withdrawnShifts: complete ? inRange.filter(record => record.color === WORKER_WITHDRAWN_COLOR).length : null,
      recognized: rows.length > 0 || /ingen (?:annullerede )?vagter/i.test(doc.body?.textContent || ''),
      complete,
      records,
      redSickMarkers: complete ? inRange.filter(record => record.color === WORKER_SICK_COLOR).length : null,
      recordCount: records.length,
      oldestDate: oldestTime === null ? null : new Date(oldestTime),
      nextOffsets: Array.from(new Set(offsets.filter(offset => offset > 0))).sort((left, right) => left - right)
    };
  }

  function parseWorkerBlockingsHTML(html) {
    const doc = parseHtml(html);
    const toggle = doc.querySelector('#fold_knap');
    return toggle ? parseLabelCount(toggle.textContent, true) : null;
  }
  function getFirstText(root, selectors) {
    for (const selector of selectors) {
      const element = root.querySelector(selector);
      if (!element) continue;
      const titled = normalizeText(element.getAttribute('title'));
      if (titled) return titled;
      const clone = element.cloneNode(true);
      clone.querySelectorAll('br').forEach(br => br.replaceWith(' '));
      const text = normalizeText(clone.textContent);
      if (text) return text;
    }
    return '';
  }

  function readUnreadValue(row, type) {
    const input = row.querySelector('input[id*="unread_count"], input[name*="unread_count"]');
    if (input) {
      for (const field of [input.id, input.name]) {
        const source = field.match(/^(vagt|generel)_unread_count(?:_|$)/i);
        if (source && source[1].toLowerCase() !== type) return null;
      }
    }
    const value = normalizeText(input ? input.value : getFirstText(row, ['[id^="new_count_"]', '[class*="unread"]']));
    // Unlike the native aggregate badge, an absent/empty row counter is not a known zero.
    const count = /^\d+$/.test(value) ? Number(value) : null;
    return Number.isSafeInteger(count) ? count : null;
  }

  function parseMessageRowIdentity(row, typeHint) {
    const source = [
      row.id || '',
      row.getAttribute('onclick') || '',
      row.querySelector('[onclick]')?.getAttribute('onclick') || ''
    ].join(' ');

    const vagtMatch = source.match(/(?:vikarsms_|MultiList\([^,]*,\s*)(\d+)[_,)](\d+)/i)
      || source.match(/(?:vikarsms_|vagt_unread_count_)(\d+)_(\d+)/i);
    if (vagtMatch) {
      return { type: 'vagt', vikarId: vagtMatch[1], vagtId: vagtMatch[2] };
    }

    const generalMatch = source.match(/(?:generelsms_|GenerelSMSConversationFromMultiList\([^,]*,?\s*)(\d+)/i)
      || row.querySelector('input[id*="unread_count"]')?.id.match(/unread_count_(\d+)/i);
    if (generalMatch) {
      return { type: 'generel', vikarId: generalMatch[1], vagtId: '' };
    }

    return typeHint === 'generel' ? null : null;
  }

  function parseMessageIndexHTML(html, typeHint = 'vagt') {
    const doc = parseHtml(html);
    const candidates = Array.from(doc.querySelectorAll(
      '.vikarsms, .generelsms, [id^="vikarsms_"], [id^="generelsms_"], [onclick*="SMSConversationFromMultiList"]'
    ));
    const seenNodes = new Set();
    const records = [];
    let complete = true;

    for (const candidate of candidates) {
      const row = candidate.closest('.vikarsms, .generelsms, [id^="vikarsms_"], [id^="generelsms_"]') || candidate;
      if (seenNodes.has(row)) continue;
      seenNodes.add(row);

      const identity = parseMessageRowIdentity(row, typeHint);
      // The visible count cannot certify a list returned for the wrong channel.
      // Use the parsed identity, since general conversations can also use .vikarsms.
      if (!identity || identity.type !== typeHint) {
        complete = false;
        continue;
      }

      const unread = readUnreadValue(row, identity.type);
      const name = getFirstText(row, [
        '.vikar_navn', '.generel_navn', '[class*="_navn"]', '[class*="name"]'
      ]).replace(/\s*\(\d+\)\s*$/, '').trim();
      const context = getFirstText(row, [
        '.vikar_vagtdata', '.generel_vagtdata', '[class*="vagtdata"]', '[class*="subject"]'
      ]);
      const activity = getFirstText(row, [
        '.vikar_dato', '.generel_dato', '[class*="_dato"]', 'time'
      ]);
      const key = identity.type === 'vagt'
        ? `vagt:${identity.vikarId}:${identity.vagtId}`
        : `generel:${identity.vikarId}`;

      records.push({
        key,
        type: identity.type,
        vikarId: identity.vikarId,
        vagtId: identity.vagtId,
        name: name || 'Ukendt vikar',
        unread,
        context,
        activity,
        snippet: ''
      });
    }

    complete = complete && records.every(record => record.unread !== null);
    const list = doc.querySelector('#vikar_sms_list');
    const empty = candidates.length === 0 && (
      (!!list && !list.childElementCount && !normalizeText(list.textContent))
      || /^(?:Endnu ikke aktiveret|ingen beskeder)[.!]?$/i.test(normalizeText(doc.body?.textContent))
    );
    return {
      records,
      unread: complete ? records.reduce((sum, record) => sum + record.unread, 0) : null,
      recognized: complete && (records.length > 0 || empty)
    };
  }

  function parseSidebarPreviews(doc = document) {
    const previews = [];
    for (const row of Array.from(doc.querySelectorAll('.komm_log_sms, .komm_log_sms_vagt'))) {
      const source = [row.className || '', row.id || '', row.getAttribute('onclick') || ''].join(' ');
      const specificMatch = source.match(/komm_log_sms_vagt_(\d+)_(\d+)/i)
        || source.match(/showsmslog\(\s*(\d+)\s*,\s*(\d+)/i);
      const generalMatch = source.match(/(?:gen_vagt_|gen_bruger_|OpenSMSDialog\(\s*)(\d+)/i);
      if (!specificMatch && !generalMatch) continue;

      const type = specificMatch ? 'vagt' : 'generel';
      const vikarId = specificMatch?.[1] || generalMatch?.[1] || '';
      const vagtId = specificMatch?.[2] || '';
      const incoming = !!specificMatch || /(?:^|\s)gen_vagt(?:_|\s)/i.test(source);
      const name = getFirstText(row, [
        '[class*="navn"]', '[class*="name"]', '.komm_log_sms_header', 'span[style*="font-weight:bold"]', 'strong', 'b'
      ]);
      let snippet = getFirstText(row, [
        '[class*="besked"]', '[class*="message"]', '[class*="tekst"]', '[class*="text"]'
      ]);
      const fullText = normalizeText(row.textContent);
      if (!snippet) {
        snippet = name && fullText.startsWith(name)
          ? normalizeText(fullText.slice(name.length))
          : fullText;
      }

      const overlay = row.querySelector('img[src*="overlay"]')?.parentElement;
      const unread = !!overlay && hasDisplayBlock(overlay);

      previews.push({
        type,
        vikarId,
        vagtId,
        name,
        snippet: truncateText(snippet, 300),
        incoming,
        unread
      });
    }
    return previews;
  }

  function enrichMessageRecords(records, sidebarPreviews) {
    const previews = Array.isArray(sidebarPreviews) ? sidebarPreviews : [];
    return records.map(record => {
      const matchesThread = preview => preview
        && preview.type === record.type
        && String(preview.vikarId) === String(record.vikarId)
        && (record.type !== 'vagt' || String(preview.vagtId || '') === String(record.vagtId || ''));
      const matchingPreviews = previews.filter(matchesThread);
      const unreadIncoming = matchingPreviews.find(preview => preview.incoming === true && preview.unread === true);
      const unreadOutgoing = matchingPreviews.find(preview => preview.incoming === false && preview.unread === true);
      const sidebar = unreadIncoming || unreadOutgoing;
      const snippet = sidebar?.snippet || '';
      const name = record.name === 'Ukendt vikar' && sidebar?.name ? sidebar.name : record.name;
      const incoming = record.type === 'vagt' || unreadIncoming ? true : (unreadOutgoing ? false : null);
      return { ...record, name, incoming, snippet: truncateText(snippet, 300) };
    });
  }

  function buildMessageRecordMap(sourceRecords, sidebarPreviews) {
    return recordsToMap(enrichMessageRecords(sourceRecords, sidebarPreviews));
  }

  function messageRecordSignature(record) {
    return [
      clampInteger(record.unread, 0),
      normalizeText(record.snippet)
    ].join('|');
  }

  function recordsToMap(records) {
    const map = {};
    for (const source of records || []) {
      if (!source?.key) continue;
      const record = { ...source, unread: clampInteger(source.unread, 0) };
      record.signature = messageRecordSignature(record);
      map[record.key] = record;
    }
    return map;
  }

  function countUnreadMessageThreads(recordMap) {
    return Object.values(recordMap || {}).filter(record => clampInteger(record?.unread, 0) > 0).length;
  }

  function isIncomingMessageRecord(record) {
    if (!record || clampInteger(record.unread, 0) <= 0) return false;
    return record.type === 'vagt' || record.incoming === true;
  }

  function countIncomingUnreadThreads(recordMap) {
    return Object.values(recordMap || {}).filter(isIncomingMessageRecord).length;
  }

  function hasUnresolvedGeneralDirection(recordMap) {
    return Object.values(recordMap || {}).some(record => record?.type === 'generel'
      && clampInteger(record.unread, 0) > 0
      && record.incoming !== true
      && record.incoming !== false);
  }

  function resolveMessageCounterTotal(counters, vagtRecords, generalRecords) {
    const values = counters || {};
    const vagtThreadTotal = (vagtRecords || []).filter(record => clampInteger(record?.unread, 0) > 0).length;
    const generalThreadTotal = (generalRecords || []).filter(record => clampInteger(record?.unread, 0) > 0).length;
    return (values.vagt ?? vagtThreadTotal)
      + (values.generel ?? generalThreadTotal)
      + (values.brugere ?? 0);
  }

  function messageEventId(record) {
    if (!record?.key) return '';
    if (record.messageIdentity) return `${record.key}|history:${record.messageIdentity}`;
    const activity = stableMessageActivity(record.activity);
    return `${record.key}|${record.signature || messageRecordSignature(record)}${activity ? '|at:' + activity : ''}`;
  }

  function stableMessageActivity(value) {
    const text = normalizeText(value);
    return /^(?:\d{1,2}:\d{2}|\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?(?:\s+\d{1,2}:\d{2})?)$/.test(text) ? text : '';
  }

  function pruneSeenMessageEvents(value, time = Date.now()) {
    const source = value && typeof value === 'object' ? value : {};
    const oldest = time - MESSAGE_SEEN_TTL_MS;
    return Object.fromEntries(Object.entries(source)
      .map(([eventId, timestamp]) => [eventId, clampInteger(timestamp, 0)])
      .filter(([eventId, timestamp]) => !!eventId && timestamp >= oldest)
      .sort((left, right) => right[1] - left[1])
      .slice(0, MESSAGE_SEEN_LIMIT));
  }

  function rememberMessageRecords(seen, recordMap, time = Date.now()) {
    const next = { ...(seen || {}) };
    for (const record of Object.values(recordMap || {})) {
      if (!isIncomingMessageRecord(record)) continue;
      const eventId = messageEventId(record);
      if (eventId) next[eventId] = time;
    }
    return pruneSeenMessageEvents(next, time);
  }

  function carryForwardMessageDetails(currentMap, previousMap) {
    const current = currentMap || {};
    const previous = previousMap || {};
    const result = {};
    for (const [key, source] of Object.entries(current)) {
      const old = previous[key];
      const sameUnread = old && clampInteger(source.unread, 0) === clampInteger(old.unread, 0)
        && stableMessageActivity(source.activity) === stableMessageActivity(old.activity);
      const record = { ...source };
      if (sameUnread) {
        if (!record.snippet && old.snippet) record.snippet = old.snippet;
        if ((!record.name || record.name === 'Ukendt vikar') && old.name) record.name = old.name;
        if (!record.context && old.context) record.context = old.context;
        if (typeof record.incoming !== 'boolean' && typeof old.incoming === 'boolean') {
          record.incoming = old.incoming;
        }
      }
      record.signature = messageRecordSignature(record);
      result[key] = record;
    }
    return result;
  }

  function diffMessageThreads(previousMap, currentMap) {
    const previous = previousMap || {};
    const current = currentMap || {};
    const events = [];

    for (const record of Object.values(current)) {
      if (!record || record.unread <= 0) continue;
      const old = previous[record.key];
      const signature = record.signature || messageRecordSignature(record);
      let delta = 0;

      if (record.messageIdentity) {
        delta = old?.messageIdentity === record.messageIdentity ? 0 : 1;
      } else if (!old) {
        delta = record.unread;
      } else if (record.unread > clampInteger(old.unread, 0)) {
        delta = record.unread - clampInteger(old.unread, 0);
      } else if (record.type === 'generel' && record.incoming === true && old.incoming !== true) {
        delta = 1;
      } else if (
        clampInteger(old.unread, 0) > 0
        && signature !== (old.signature || messageRecordSignature(old))
        && normalizeText(record.snippet)
        && normalizeText(old.snippet)
        && normalizeText(record.snippet) !== normalizeText(old.snippet)
      ) {
        delta = 1;
      }

      if (delta > 0) {
        events.push({
          kind: 'thread',
          key: record.key,
          eventId: messageEventId({ ...record, signature }),
          signature,
          delta,
          record
        });
      }
    }
    return events;
  }

  function mergePendingEvents(existing, additions, uniqueBy = 'eventId') {
    const merged = new Map();
    for (const event of existing || []) {
      if (event?.[uniqueBy]) merged.set(event[uniqueBy], event);
    }
    for (const event of additions || []) {
      if (!event?.[uniqueBy]) continue;
      if (event.key) {
        for (const [id, pending] of merged) {
          if (pending.key === event.key && id !== event[uniqueBy]) merged.delete(id);
        }
      }
      merged.set(event[uniqueBy], event);
    }
    return Array.from(merged.values());
  }

  function genericMessageStillUnread(event, currentTotal, rawTotal, userFallback, partial = false) {
    if (rawTotal === 0) return false;
    if (event.targetUsers != null) return userFallback >= event.targetUsers;
    // On partial polls the raw count may include threads awaiting a direction check.
    const total = partial ? Math.max(currentTotal || 0, rawTotal || 0) : currentTotal;
    if (event.targetOther != null) return total - userFallback >= event.targetOther;
    return total >= clampInteger(event.targetTotal, 1);
  }

  function prunePendingMessageEvents(pending, currentMap, currentTotal, rawTotal = currentTotal, userFallback) {
    const map = currentMap || {};
    return (pending || []).filter(event => {
      if (event.kind === 'generic') return genericMessageStillUnread(event, currentTotal, rawTotal, userFallback);
      const record = map[event.key];
      if (record?.unread > 0 && record.incoming == null) return true;
      if (!isIncomingMessageRecord(record)) return false;
      if (event.record?.messageIdentity) return event.record.messageIdentity === record.messageIdentity;
      const activity = stableMessageActivity(event.record?.activity);
      if (activity && stableMessageActivity(record.activity) && activity !== stableMessageActivity(record.activity)) return false;
      return !event.signature || event.signature === (record.signature || messageRecordSignature(record));
    });
  }

  function parseGeneralMessageHistoryHTML(html) {
    const doc = parseHtml(html);
    const table = Array.from(doc.querySelectorAll('table.newlargetable')).find(candidate => {
      const headers = Array.from(candidate.rows[0]?.cells || []).map(cell => normalizeText(cell.textContent));
      return ['Tidspunkt','Til/fra','Type','Person','Tekst'].every((name,index) => headers[index] === name);
    });
    if (!table) throw new Error('Kunne ikke genkende kommunikationsloggen');
    const messages = [];
    for (const row of Array.from(table.rows).slice(1)) {
      const cells = row.cells;
      if (normalizeText(cells[2]?.querySelector('.msgtypecontainer')?.textContent) !== 'GENEREL') continue;
      if (!cells[2].querySelector('img[src$="log_sms.png"]')) continue;
      const direction = normalizeText(cells[1]?.textContent);
      if (!['Vikaren','AJOUR'].includes(direction)) throw new Error('Ukendt beskedretning i loggen');
      const match = normalizeText(cells[0]?.textContent).match(/^(\d{2})\.(\d{2})\.(\d{4})\s*kl\.\s*(\d{2}):(\d{2})$/);
      const body = cells[4]?.querySelector('.emailcontainer_body')?.cloneNode(true);
      if (!match || !body) throw new Error('Beskedens indhold eller tidspunkt kunne ikke bekræftes');
      const [, day, month, year, hour, minute] = match;
      const date = new Date(+year, +month - 1, +day, +hour, +minute);
      if (date.getFullYear() !== +year || date.getMonth() !== +month - 1 || date.getDate() !== +day
        || +hour > 23 || +minute > 59) throw new Error('Ugyldigt tidspunkt i beskedloggen');
      body.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
      messages.push({ incoming:direction === 'Vikaren', text:normalizeText(body.textContent), messageAt:date.getTime() });
    }
    if (!messages.length) throw new Error('Ingen generel besked fundet i logperioden');
    messages.sort((a,b) => b.messageAt - a.messageAt);
    const latest = messages[0];
    // The log is newest first. Repeated identical messages within a minute still get a distinct identity.
    const sameMinute = messages.filter(message => message.messageAt === latest.messageAt
      && message.incoming === latest.incoming && message.text === latest.text).length;
    const identity = notificationDeliveryId('history', {
      title:`${latest.messageAt}|${latest.incoming}|${sameMinute}`, body:latest.text
    });
    return { incoming:latest.incoming, snippet:truncateText(latest.text, 220), messageIdentity:identity, messageAt:latest.messageAt };
  }

  function generalMessageIndex(records, time = Date.now()) {
    const date = new Date(time);
    const day = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    return Object.fromEntries(records.map(record => [record.key, {
      unread:record.unread, activity:normalizeText(record.activity), day
    }]));
  }

  function generalIndexChanged(current, previous) {
    return !previous || current.unread !== previous.unread
      || (/^\d{1,2}:\d{2}$/.test(current.activity)
        && (current.activity !== previous.activity || current.day !== previous.day));
  }

  function selectGeneralHistoryRecords(visible, all, previous, time = Date.now()) {
    const index = generalMessageIndex([...all, ...visible], time);
    const visibleKeys = new Set(visible.map(record => record.key));
    const records = new Map(visible.filter(record => record.unread > 0).map(record => [record.key, { ...record, hidden:false }]));
    for (const record of all) {
      if (!record.unread || records.has(record.key)) continue;
      const old = previous.records?.[record.key];
      const changed = previous.generalIndex && generalIndexChanged(index[record.key], previous.generalIndex[record.key]);
      // Hidden old conversations form a baseline, not a backlog to send after installing the update.
      if (changed || old?.hidden) records.set(record.key, { ...record, hidden:!visibleKeys.has(record.key) });
    }
    return { index, records:Array.from(records.values()).map(record => {
      const oldIndex = previous.generalIndex?.[record.key], current = index[record.key];
      const old = previous.records?.[record.key];
      const advanced = !!previous.generalIndex && (!oldIndex || current.unread > oldIndex.unread
        || (/^\d{1,2}:\d{2}$/.test(current.activity)
          && (current.activity !== oldIndex.activity || current.day !== oldIndex.day)));
      // Retain observed new activity through deferred history reads, never infer it from visibility.
      return { ...record, historyAfterBaseline:advanced || (old?.incoming == null && old?.historyAfterBaseline === true) };
    }) };
  }

  async function enrichGeneralMessageHistories(snapshot) {
    const previous = loadJson(ST_MSG_KEY, getDefaultMessageState());
    const records = { ...snapshot.records };
    const time = Date.now();
    const candidates = [];
    for (const source of snapshot.sourceRecords || []) {
      if (source.type !== 'generel') continue;
      const old = previous.records?.[source.key];
      const changed = generalIndexChanged(snapshot.generalIndex[source.key], previous.generalIndex?.[source.key]);
      const reusable = old?.messageIdentity && typeof old.incoming === 'boolean' && !changed;
      if (reusable) {
        records[source.key] = { ...old, ...source, incoming:old.incoming, snippet:old.snippet,
          messageIdentity:old.messageIdentity, messageAt:old.messageAt, historyCheckedAt:old.historyCheckedAt };
      } else {
        records[source.key] = { ...source, incoming:null, snippet:'', messageIdentity:old?.messageIdentity,
          historyRetryAt:old?.historyRetryAt || 0 };
      }
      const refresh = reusable && /^\d{1,2}:\d{2}$/.test(source.activity)
        && time - (old.historyCheckedAt || 0) >= GENERAL_HISTORY_REFRESH_MS;
      // After changed rows, let retries and due refreshes share the same oldest-attempt queue.
      if (!reusable || refresh) candidates.push({ source, priority:changed ? 0 : 1,
        lastAttempt:old?.historyRetryAt || old?.historyCheckedAt || 0 });
    }
    candidates.sort((a,b) => a.priority - b.priority || a.lastAttempt - b.lastAttempt);
    await mapLimit(candidates.slice(0, GENERAL_HISTORY_BATCH_SIZE), 2, async ({source}) => {
      try {
        const html = await fetchDocument(ORIGIN + '/index.php?page=get_kommunikation_log&ajax=true&vikar_id='
          + encodeURIComponent(source.vikarId) + '&log_offset=30&_=' + time);
        const detail = parseGeneralMessageHistoryHTML(html);
        records[source.key] = { ...source, ...detail, historyCheckedAt:time };
      } catch (_) {
        records[source.key] = { ...records[source.key], incoming:null, snippet:'', historyRetryAt:time };
      }
    });
    for (const record of Object.values(records)) record.signature = messageRecordSignature(record);
    const incomingTotal = countIncomingUnreadThreads(records);
    return { ...snapshot, records, incomingTotal, total:incomingTotal
      + clampInteger(snapshot.vagtFallback, 0) + clampInteger(snapshot.userFallback, 0) };
  }

  function parseTopMenuMessageCount(doc = document) {
    const directIds = ['vagt_unread_div', 'generel_unread_div', 'brugere_unread_div'];
    let directTotal = 0;
    let directFound = false;
    for (const id of directIds) {
      const el = doc.getElementById(id);
      if (!el) continue;
      const match = normalizeText(el.textContent).match(/\d+/);
      if (match) {
        directFound = true;
        directTotal += clampInteger(match[0], 0);
      }
    }
    if (directFound) return directTotal;

    for (const element of Array.from(doc.querySelectorAll('a, button, li, span'))) {
      const text = normalizeText(element.textContent);
      if (!/Beskeder/i.test(text)) continue;
      const match = text.match(/Beskeder\s*\((\d+)\)/i) || text.match(/\((\d+)\)/);
      if (match) return clampInteger(match[1], 0);
    }
    return null;
  }
  function cleanCellText(cell) {
    if (!cell) return '';
    const clone = cell.cloneNode(true);
    clone.querySelectorAll('script, style, input, button, [style*="display:none"], [style*="display: none"]').forEach(node => node.remove());
    return normalizeText(clone.textContent);
  }

  function stripCustomerNumber(value) {
    return normalizeText(value)
      .replace(/^\d+\s*/, '')
      .replace(/^([A-ZÆØÅ]{1,8})\s*-\s*/i, '$1 - ')
      .trim();
  }

  function cleanCustomerName(cell) {
    if (!cell) return '';
    const preferred = cell.querySelector('[id^="kunde_navn_span_"], .fullname');
    const text = normalizeText(preferred?.getAttribute('title') || preferred?.textContent || cleanCellText(cell));
    return stripCustomerNumber(text);
  }

  function parseInterestOverviewHTML(html) {
    const doc = parseHtml(html);
    const shifts = [];
    const seen = new Map();
    const countedRows = new Set();
    const missing = new Set();
    const shiftRow = /^vagtrow_(single|multi)(\d+)$/i;
    const boxes = Array.from(doc.querySelectorAll('[id^="vagtlist_synlig_interesse_display_number_"], [id*="interesse"][id*="display_number"]'));
    let invalid = false;

    for (const box of boxes) {
      const match = (box.id || '').match(/display_number_(\d+)_(single|multi)/i);
      if (!match) { invalid = true; continue; }
      const id = match[1];
      const type = match[2].toLowerCase();
      const row = box.closest('tr');
      const expected = row?.id.match(shiftRow);
      if (expected && (expected[2] !== id || expected[1].toLowerCase() !== type)) {
        invalid = true;
        continue;
      }
      if (row) countedRows.add(row);
      const countText = normalizeText(box.textContent);
      if (countText && !/^\d+$/.test(countText)) { invalid = true; continue; }
      const count = countText ? clampInteger(countText, 0) : 0;
      const key = id + ':' + type;
      if (seen.has(key)) {
        if (seen.get(key) !== count) invalid = true;
        continue;
      }
      seen.set(key, count);
      if (count <= 0) continue;

      const cells = row ? Array.from(row.children).filter(child => child.tagName === 'TD') : [];
      const header = row?.closest('table')?.querySelector('tr:has(th)');
      const column = (label, fallback) => {
        const index = Array.from(header?.cells || []).findIndex(cell => normalizeText(cell.textContent) === label);
        return index >= 0 ? cells[index] : (header ? null : cells[fallback]);
      };
      const date = cleanCellText(column('Dato', 7));
      const time = cleanCellText(column('Tidsrum', 8));
      const education = cleanCellText(column('Uddannelse', 10));
      const customer = cleanCustomerName(row?.querySelector('[id^="kunde_navn_span_"]')?.closest('td') || column('Kunde', 11));

      shifts.push({ id, type, count, date, time, education, customer });
    }

    const list = doc.querySelector('#freeVagt table.vagtlist');
    // A neighbouring, readable counter does not establish zero for a missing one.
    for (const row of doc.querySelectorAll('tr[id^="vagtrow_" i], #freeVagt table.vagtlist tr')) {
      if (countedRows.has(row)) continue;
      const identity = row.id.match(shiftRow);
      if (identity) {
        missing.add(identity[2]);
      } else if (row.closest('table') === list && row.cells.length > 1
        && !row.querySelector('th') && normalizeText(row.textContent)
        && normalizeText(row.textContent) !== '{GroupName}') {
        invalid = true;
      }
    }
    const headers = Array.from(list?.querySelectorAll('th') || []).map(cell => normalizeText(cell.textContent));
    const emptyList = !!list && ['Dato', 'Tidsrum', 'Kunde'].every(label => headers.includes(label))
      && Array.from(list.querySelectorAll('tr')).every(row => row.querySelector('th')
        || !normalizeText(row.textContent) || normalizeText(row.textContent) === '{GroupName}');
    return {
      shifts,
      missingShifts: [...missing],
      total: shifts.reduce((sum, shift) => sum + shift.count, 0),
      recognized: !invalid && (boxes.length > 0 || (!missing.size && emptyList))
    };
  }

  function parseInterestDetailHTML(html, shift) {
    const doc = parseHtml(html);
    const entries = [];
    const rows = Array.from(doc.querySelectorAll('.vikar_interresse_list_container, [id^="vagter_synlig_container_"]'));
    const seen = new Set();

    for (const row of rows) {
      const match = (row.id || '').match(/vagter_synlig_container_(\d+)_(\d+)/i);
      if (!match) continue;
      const vikarId = match[1];
      const vagtId = match[2];
      if (String(vagtId) !== String(shift.id)) continue;
      const key = `${vagtId}:${vikarId}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const name = getFirstText(row, ['.vikar_interresse_list_navn_container', '[class*="_navn_"]', '[class*="navn"]']);
      const education = getFirstText(row, ['.vikar_interresse_list_udd_container', '[class*="_udd_"]', '[class*="udd"]']);
      const interestDate = getFirstText(row, ['.vikar_interresse_list_dato_container', '[class*="_dato_"]', '[class*="dato"]']);
      entries.push({
        key,
        vikarId,
        vagtId,
        name: name || 'Ukendt vikar',
        education,
        interestDate,
        shift: { ...shift }
      });
    }
    return entries;
  }

  function entriesToMap(entries) {
    const map = {};
    for (const entry of entries || []) {
      if (entry?.key) map[entry.key] = entry;
    }
    return map;
  }

  function diffInterestPairs(previousMap, currentMap) {
    const previous = previousMap || {};
    const current = currentMap || {};
    return Object.values(current)
      .filter(entry => {
        if (!entry?.key) return false;
        const old = previous[entry.key];
        if (old) return !!(old.interestDate && entry.interestDate && old.interestDate !== entry.interestDate);
        // Expand old group-level state without re-alerting interests already seen before the update.
        const group = entry.shift?.groupId && previous[`${entry.shift.groupId}:${entry.vikarId}`];
        return !(group?.shift?.type === 'multi' && group.interestDate === entry.interestDate);
      })
      .map(entry => ({
        kind: 'interest',
        key: entry.key,
        eventId: entry.key,
        entry
      }));
  }

  function prunePendingInterestEvents(pending, currentMap) {
    const current = currentMap || {};
    return (pending || []).filter(event => {
      const entry = current[event.key];
      return !!entry && (!entry.occurrenceId || entry.occurrenceId === event.eventId)
        && !(event.entry?.interestDate && entry.interestDate
        && event.entry.interestDate !== entry.interestDate);
    });
  }

  function formatShift(shift) {
    const customer = normalizeText(shift?.customer) || `Vagt ${shift?.id || ''}`.trim();
    const when = normalizeText([shift?.date, shift?.time].filter(Boolean).join(' '));
    return [customer, when].filter(Boolean).join(' · ');
  }

  function formatMessageNotification(events) {
    const list = Array.isArray(events) ? events : [];
    const total = list.reduce((sum, event) => sum + Math.max(1, clampInteger(event.delta, 1)), 0);
    let title;
    let body;

    if (list.length === 1 && list[0].kind !== 'generic') {
      const record = list[0].record || {};
      title = `Ny besked fra ${record.name || 'en vikar'}`;
      const lines = [];
      if (record.snippet) lines.push(truncateText(record.snippet, 500));
      else lines.push('Ny ulæst besked');
      if (record.type === 'vagt' && record.context) {
        lines.push('Vagt: ' + truncateText(record.context, 260));
      }
      body = lines.join('\n');
    } else {
      title = `${total || list.length} nye Temponizer-beskeder`;
      const lines = list.slice(0, 3).map(event => {
        if (event.kind === 'generic') return event.text || 'Ny ulæst besked';
        const record = event.record || {};
        const detail = record.snippet
          || (record.type === 'vagt' ? record.context : '')
          || 'Ny ulæst besked';
        return `${record.name || 'Ukendt vikar'}: ${truncateText(detail, 190)}`;
      });
      if (list.length > 3) lines.push(`+${list.length - 3} flere`);
      body = lines.join('\n');
    }

    title = truncateText(title, 80);
    body = truncateText(body, 850);
    return { title, body, toast: truncateText(`${title}: ${body}`, 260) };
  }

  function formatInterestNotification(events) {
    const list = Array.isArray(events) ? events : [];
    let title;
    let body;

    if (list.length === 1) {
      const entry = list[0].entry || {};
      title = `Ny interesse fra ${entry.name || 'en vikar'}`;
      const lines = [formatShift(entry.shift)];
      if (entry.education) lines.push(truncateText(entry.education, 160));
      body = lines.filter(Boolean).join('\n');
    } else {
      title = `${list.length} nye interesser`;
      const lines = list.slice(0, 3).map(event => {
        const entry = event.entry || {};
        return `${entry.name || 'Ukendt vikar'}: ${truncateText(formatShift(entry.shift), 190)}`;
      });
      if (list.length > 3) lines.push(`+${list.length - 3} flere`);
      body = lines.join('\n');
    }

    title = truncateText(title, 80);
    body = truncateText(body, 850);
    return { title, body, toast: truncateText(`${title}: ${body}`, 260) };
  }

  async function mapLimit(items, limit, mapper) {
    const list = Array.from(items || []);
    const results = new Array(list.length);
    let nextIndex = 0;
    const workerCount = Math.max(1, Math.min(clampInteger(limit, 1), list.length || 1));

    async function worker() {
      while (nextIndex < list.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await mapper(list[index], index);
      }
    }

    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return results;
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : structuredCloneFallback(fallback);
    } catch (_) {
      return structuredCloneFallback(fallback);
    }
  }

  function structuredCloneFallback(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      runtimeGuard.fail('storage');
      console.warn('[TP] Kunne ikke gemme lokal status', diagnostics.errorKind(error));
    }
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS, responseType = 'text', trace) {
    const finish = diagnostics.begin(diagnostics.requestScope(url), 3000, 'request', trace && {...trace, timeoutMs});
    const probe = diagnostics.nativeRead?.(url,timeoutMs);
    let timeoutSource;
    let requestError = null;
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        timeoutSource = 'timer';
        reject(new Error('TP_FETCH_TIMEOUT'));
        controller.abort();
      }, timeoutMs);
    });
    try {
      return await Promise.race([deadline, (async () => {
        const { requireFull, ...requestOptions } = options || {};
        const response = await fetch(url, {
          credentials: 'same-origin',
          cache: 'no-store',
          ...requestOptions,
          signal: controller.signal,
          headers: {
            'Cache-Control': 'no-cache',
            'Pragma': 'no-cache',
            ...(options.headers || {})
          }
        });
        probe?.headers(response.status);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (requireFull && (response.status !== 200 || response.headers?.has?.('Content-Range'))) {
          throw new Error('TP_INCOMPLETE_RESPONSE');
        }
        return await response[responseType]();
      })()]);
    } catch (error) {
      requestError = error;
      throw error;
    } finally {
      clearTimeout(timer);
      finish(requestError,{timeoutSource});
      probe?.finish(requestError,timeoutSource);
    }
  }

  function fetchDocument(url, options, trace) {
    return fetchText(url, options, trace, true);
  }

  async function fetchText(url, options, trace, asDocument = false) {
    const html = await fetchWithTimeout(url, options, FETCH_TIMEOUT_MS, 'text', trace);
    const doc = parseHtml(html);
    if (doc.querySelector('#login-form, form[action*="login"]')) {
      throw new Error('TP_LOGIN_REQUIRED');
    }
    return asDocument ? doc : html;
  }

  async function fetchJson(url, options) {
    return fetchWithTimeout(url, options, FETCH_TIMEOUT_MS, 'json');
  }
  async function fetchIncomingCallMatches(phone, checkId = diagnostics.nextCheck()) {
    const normalized = normalizePhoneNumber(phone);
    if (!normalized) return [];
    const body = new URLSearchParams({
      page: 'do_gen_search',
      ajax: 'true',
      term: normalized
    }).toString();
    const html = await fetchDocument(ORIGIN + '/index.php', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body
    }, {step:'lookup',checkId});
    return parseIncomingCallSearchHTML(html, normalized);
  }

  function buildWorkerProfileURL(workerId, hash = '') {
    return ORIGIN + '/index.php?page=showvikaroplysninger&vikar_id=' + encodeURIComponent(workerId) + hash;
  }

  function loadWorkerHoverCache() {
    const cache = loadJson(WORKER_HOVER_CACHE_KEY, { entries: {} });
    return cache && typeof cache === 'object' && cache.entries && typeof cache.entries === 'object'
      ? cache
      : { entries: {} };
  }

  function getCachedWorkerHoverData(workerId) {
    const entry = loadWorkerHoverCache().entries[String(workerId)];
    return entry && entry.expires > now() && entry.data ? entry.data : null;
  }

  function saveCachedWorkerHoverData(workerId, data) {
    const cache = loadWorkerHoverCache();
    const currentTime = now();
    cache.entries[String(workerId)] = {
      expires: currentTime + WORKER_HOVER_CACHE_MS,
      touched: currentTime,
      data
    };
    const entries = Object.entries(cache.entries)
      .filter(([, entry]) => entry?.expires > currentTime && entry?.data)
      .sort((left, right) => (right[1].touched || 0) - (left[1].touched || 0))
      .slice(0, WORKER_HOVER_CACHE_LIMIT);
    cache.entries = Object.fromEntries(entries);
    saveJson(WORKER_HOVER_CACHE_KEY, cache);
  }

  function fetchWorkerPage(url) {
    return fetchDocument(url, {requireFull:true, redirect:'error'});
  }

  async function fetchWorkerCancellationSummary(workerId, range, type = 'annullerede', needNextPage) {
    if (!WORKER_CANCELLED_TYPES.includes(type)) throw new Error('Ukendt annulleringsliste');
    const pendingOffsets = [0];
    const visitedOffsets = new Set();
    const records = new Map();
    let withdrawnShifts = 0;

    while (pendingOffsets.length && visitedOffsets.size < WORKER_HOVER_CANCEL_PAGE_LIMIT) {
      const offset = pendingOffsets.shift();
      if (visitedOffsets.has(offset)) continue;
      if (visitedOffsets.size && needNextPage && !needNextPage()) return null;
      visitedOffsets.add(offset);
      const url = ORIGIN + '/index.php?page=vagtlist_get&ajax=true&switchpage=true&vikar_id=' +
        encodeURIComponent(workerId) + '&type=' + type + '&field=dato&sort=desc&offset=' + offset;
      const html = await fetchWorkerPage(url);
      if (!range) {
        const page = parseWorkerHistoryPage(html, type);
        if (!page.rows.length && (offset || page.offsets.length || pendingOffsets.length)) throw new Error('Tom side i vagthistorik');
        for (const row of page.rows) addWorkerHistoryRow(records, row);
        for (const next of page.offsets) if (!visitedOffsets.has(next) && !pendingOffsets.includes(next)) pendingOffsets.push(next);
        continue;
      }
      const parsed = parseWorkerCancellationHTML(html, range);
      if (!parsed.recognized) throw new Error('Annullerede vagter kunne ikke kontrolleres');
      if (!parsed.complete) return { withdrawnShifts: null };
      for (const record of parsed.records) {
        const previous = records.get(record.id);
        if (previous && (previous.date.getTime() !== record.date.getTime() || previous.color !== record.color)) return { withdrawnShifts: null };
        if (previous) continue;
        records.set(record.id, record);
        const time = record.date.getTime();
        if (record.color === WORKER_WITHDRAWN_COLOR && time >= (range?.start?.getTime() ?? -Infinity) && time <= (range?.end?.getTime() ?? Infinity)) withdrawnShifts++;
      }

      for (const nextOffset of parsed.nextOffsets) {
        if (!visitedOffsets.has(nextOffset) && !pendingOffsets.includes(nextOffset)) pendingOffsets.push(nextOffset);
      }
    }

    if (!range) return pendingOffsets.length ? null : records;
    return { withdrawnShifts: pendingOffsets.length ? null : withdrawnShifts };
  }

  async function fetchWorkerHoverData(workerId, cacheChecked, needNextPage, showBase) {
    if (!cacheChecked) {
      const cached = cachedWorkerOverview(workerId);
      if (cached) return cached;
    }

    const range = getWorkerHoverDateRange();
    const profileUrl = buildWorkerProfileURL(workerId);
    const statsUrl = ORIGIN + '/index.php?page=get_vikar_statistik_detail&ajax=true&vikar_id=' +
      encodeURIComponent(workerId) + '&stat_periode_start=' + encodeURIComponent(range.startText) +
      '&stat_periode_slut=' + encodeURIComponent(range.endText) + '&kunder_stat_sel=0';
    const blockingsUrl = ORIGIN + '/index.php?page=get_blokeringer&vikar_id=' +
      encodeURIComponent(workerId) + '&ajax=true';

    const basis = Promise.allSettled([
      fetchWorkerPage(profileUrl).then(html => parseWorkerProfileHTML(html, workerId)),
      fetchWorkerPage(statsUrl).then(parseWorkerStatsHTML),
      fetchWorkerPage(blockingsUrl).then(parseWorkerBlockingsHTML)
    ]);
    const cancellations = fetchWorkerCancellationSummary(workerId, undefined, 'annullerede', needNextPage).catch(() => null);
    const [profileResult, statsResult, blockingsResult] = await basis;
    const profile = profileResult.status === 'fulfilled' ? profileResult.value : {};
    const stats = statsResult.status === 'fulfilled' ? statsResult.value : {};
    const counts = profile.historyCounts;
    // Both totals need all five tabs. Paid rows may also appear as cancellations.
    const complete = counts && Object.values(counts).every(Number.isSafeInteger);
    const data = {
      completedShifts: stats.completedShifts ?? null,
      totalCompletedShifts: complete ? profile.totalCompletedShifts : null,
      historySource: complete ? {counts, cancellations:null} : null,
      complaints: profile.complaints ?? null,
      blockings: blockingsResult.status === 'fulfilled' ? blockingsResult.value : null
    };
    if (complete) showBase(data);
    const rows = await cancellations;
    if (!rows && [profileResult, statsResult, blockingsResult].every(result => result.status === 'rejected')) {
      throw new Error('Alle vikarens datakilder fejlede');
    }
    if (complete) data.historySource.cancellations = rows;
    return data;
  }

  let workerHoverActive = 0;
  const workerHoverJobs = new Map();

  async function runWorkerHoverJob(key, job, cacheChecked) {
    job.active = true;
    workerHoverActive++;
    const needNextPage = () => {
      // Reopening a photo may add a new consumer while the previous page is in flight.
      if (job.consumers.some(consumer => consumer.isCurrent())) return true;
      job.stopped = true;
      return false;
    };
    const showBase = data => {
      job.base = data;
      for (const consumer of job.consumers) consumer.showBase?.(data);
    };
    try {
      const data = await fetchWorkerHoverData(key, cacheChecked, needNextPage, showBase);
      job.resolve(job.stopped ? null : data);
    } catch (error) {
      job.reject(error);
    } finally {
      // A stopped scan may still await a profile while a fresh lookup has already started.
      if (workerHoverJobs.get(key) === job) workerHoverJobs.delete(key);
      workerHoverActive--;
      drainWorkerHoverQueue();
    }
  }

  function drainWorkerHoverQueue(justChecked = null) {
    for (const [key, job] of workerHoverJobs) {
      if (job.active) continue;
      if (!job.consumers.some(consumer => consumer.isCurrent())) {
        workerHoverJobs.delete(key);
        job.resolve(null);
        continue;
      }
      // Only a job started in this same synchronous lookup can skip a second
      // storage read. Delayed jobs must check for newly available data again.
      if (workerHoverActive < 2) void runWorkerHoverJob(key, job, key === justChecked);
    }
  }

  function getWorkerHoverData(workerId, isCurrent = () => true, showBase) {
    const key = String(workerId);
    const cached = cachedWorkerOverview(key);
    if (cached) {
      drainWorkerHoverQueue();
      return Promise.resolve(cached);
    }
    let job = workerHoverJobs.get(key);
    if (!job || job.stopped) {
      let resolve, reject;
      const promise = new Promise((onSuccess, onError) => { resolve = onSuccess; reject = onError; });
      job = {promise, resolve, reject, consumers:[]};
      workerHoverJobs.set(key, job);
    }
    job.consumers.push({isCurrent, showBase});
    if (job.base) showBase?.(job.base);
    drainWorkerHoverQueue(key);
    return job.promise;
  }

  async function fetchWorkerCustomerHistory(workerId) {
    const cacheKey = 'history:' + workerId;
    const cached = getCachedWorkerHoverData(cacheKey);
    if (cached?.byCustomer) return cached.byCustomer;
    const counts = parseWorkerCompletedCounts(await fetchWorkerPage(buildWorkerProfileURL(workerId)), workerId);
    const records = await readWorkerCompletedRows(workerId, counts);
    const byCustomer = workerCustomerCounts(records, workerLocalTime());
    saveCachedWorkerHoverData(cacheKey, {byCustomer});
    return byCustomer;
  }

  async function readWorkerCompletedRows(workerId, counts) {
    if (!WORKER_COMPLETED_TYPES.every(type => Number.isSafeInteger(counts[type]) && counts[type] >= 0)) throw new Error('Ufuldstændig vagtoversigt');
    const records = new Map();
    let pages = 0;
    for (const type of WORKER_COMPLETED_TYPES) {
      if (counts[type] === 0) continue;
      const pending = [0], visited = new Set(), seen = new Set();
      while (pending.length) {
        const offset = pending.shift();
        if (visited.has(offset)) continue;
        if (++pages > 30) throw new Error('Vagthistorik overstiger sidegrænsen');
        visited.add(offset);
        const params = new URLSearchParams({page:'vagtlist_get', ajax:'true', switchpage:'true',
          vikar_id:String(workerId), type, field:'dato', sort:'desc', offset:String(offset)});
        const parsed = parseWorkerCompletedPage(await fetchWorkerPage(ORIGIN + '/index.php?' + params), type);
        if (!parsed.rows.length) throw new Error('Ufuldstændig vagthistorik');
        for (const row of parsed.rows) {
          // Adjacent pages can overlap; identical rows still count only once.
          seen.add(row.id);
          addWorkerHistoryRow(records, row);
        }
        for (const next of parsed.offsets) if (!visited.has(next) && !pending.includes(next)) pending.push(next);
      }
      if (seen.size !== counts[type]) throw new Error('Ikke alle afholdte vagter kunne kontrolleres');
    }
    return records;
  }

  function workerCustomerCounts(records, cutoff) {
    const byCustomer = {};
    for (const row of records.values()) {
      if (row.end <= cutoff) byCustomer[row.customer] = (byCustomer[row.customer] || 0) + 1;
    }
    return byCustomer;
  }

  let workerHistoryActive = 0;
  async function getWorkerCustomerHistory(workerId, customerNumber) {
    if (!/^\d+$/.test(String(workerId)) || !/^\d+$/.test(String(customerNumber))) return null;
    const key = 'history:' + workerId;
    const cached = getCachedWorkerHoverData(key);
    if (cached?.byCustomer) return cached.byCustomer[customerNumber] ?? 0;
    if (!workerHoverRequests.has(key)) {
      // Rapid movement across photos must not launch an unbounded history scan.
      if (workerHistoryActive >= 2) return null;
      workerHistoryActive++;
      workerHoverRequests.set(key, fetchWorkerCustomerHistory(workerId).finally(() => {
        workerHoverRequests.delete(key);
        workerHistoryActive--;
      }));
    }
    const byCustomer = await workerHoverRequests.get(key);
    return byCustomer[customerNumber] ?? 0;
  }
  async function fetchMessageSnapshot() {
    const stamp = Date.now();
    const [counterResult, vagtResult, generalResult, allGeneralResult] = await Promise.allSettled([
      fetchJson(MSG_COUNTER_URL + '&_=' + stamp),
      fetchDocument(MSG_LIST_URLS.vagt + '&_=' + stamp),
      fetchDocument(MSG_LIST_URLS.generel + '&_=' + stamp),
      fetchDocument(MSG_LIST_URLS.allGenerel + '&_=' + stamp)
    ]);

    const loginFailure = [vagtResult, generalResult, allGeneralResult].find(result =>
      result.status === 'rejected' && diagnostics.errorKind(result.reason) === 'login');
    if (loginFailure) throw loginFailure.reason;

    if (counterResult.status === 'rejected' && vagtResult.status === 'rejected' && generalResult.status === 'rejected') {
      throw new Error('Alle beskedkilder fejlede');
    }
    // User messages have no list fallback; a failed counter must not become zero.
    if (counterResult.status === 'rejected') {
      throw new Error('Beskedtællerne kunne ikke kontrolleres. Seneste kendte status bevares.');
    }

    const counters = parseMessageCounters(counterResult.value);
    if (counters.brugere === null) {
      throw new Error('Tælleren for brugerbeskeder er ukendt. Seneste kendte status bevares.');
    }
    const vagtIndex = vagtResult.status === 'fulfilled'
      ? parseMessageIndexHTML(vagtResult.value, 'vagt')
      : { records: [], unread: 0, recognized: false };
    const generalIndex = generalResult.status === 'fulfilled'
      ? parseMessageIndexHTML(generalResult.value, 'generel')
      : { records: [], unread: 0, recognized: false };
    const allGeneralIndex = allGeneralResult.status === 'fulfilled'
      ? parseMessageIndexHTML(allGeneralResult.value, 'generel')
      : { records: [], unread: 0, recognized:false };
    const vagtAvailable = vagtResult.status === 'fulfilled' && vagtIndex.unread !== null
      && (vagtIndex.recognized || counters.vagt === 0);
    const generalAvailable = generalResult.status === 'fulfilled' && generalIndex.unread !== null
      && (generalIndex.recognized || counters.generel === 0);
    // Hidden conversations are independent of the visible unread counter.
    const allGeneralAvailable = allGeneralResult.status === 'fulfilled'
      && allGeneralIndex.unread !== null && allGeneralIndex.recognized;
    if (!vagtAvailable || !generalAvailable || !allGeneralAvailable) {
      throw new Error('Beskedoversigten er ufuldstændig. Seneste kendte status bevares.');
    }

    let effectiveCounters = counters;
    // Page DOM can lag behind another tab. Notification text comes from a fresh read-only overview.
    let sidebar = [];
    const previousState = loadJson(ST_MSG_KEY, getDefaultMessageState());
    const selectedGeneral = selectGeneralHistoryRecords(generalIndex.records, allGeneralIndex.records, previousState, stamp);
    const sourceRecords = [...vagtIndex.records, ...selectedGeneral.records].filter(record => record.unread > 0);
    const vagtTotal = counters.vagt
      ?? vagtIndex.records.filter(record => record.unread > 0).length;
    const counterTotal = resolveMessageCounterTotal(counters, vagtIndex.records, generalIndex.records);
    let recordMap = carryForwardMessageDetails(
      buildMessageRecordMap(sourceRecords, sidebar),
      previousState.records || {}
    );
    let detailedTotal = countUnreadMessageThreads(recordMap);
    let incomingTotal = countIncomingUnreadThreads(recordMap);
    const topMenuTotal = parseTopMenuMessageCount(document);
    let topMenuFallback = 0;
    let homepageEnriched = false;

    // Topmenuens DOM kan være forsinket. Brug den kun som signal til at hente
    // en frisk, læsende forside og accepter først derefter en højere total.
    if ((topMenuTotal ?? 0) > counterTotal) {
      try {
        const homepageDoc = await fetchDocument(ORIGIN + '/index.php?_=' + Date.now());
        const freshTopMenuTotal = parseTopMenuMessageCount(homepageDoc) ?? 0;
        if (freshTopMenuTotal > counterTotal) {
          const inferredGeneral = Math.max(0, freshTopMenuTotal - vagtTotal);
          effectiveCounters = {
            ...counters,
            generel: Math.max(counters.generel ?? 0, inferredGeneral)
          };
          sidebar = parseSidebarPreviews(homepageDoc);
          recordMap = carryForwardMessageDetails(
            buildMessageRecordMap(sourceRecords, sidebar),
            previousState.records || {}
          );
          detailedTotal = countUnreadMessageThreads(recordMap);
          incomingTotal = countIncomingUnreadThreads(recordMap);
          topMenuFallback = freshTopMenuTotal;
          homepageEnriched = true;
        }
      } catch (error) {
        console.warn('[TP][MSG] Kunne ikke bekræfte topmenuens beskedtal', diagnostics.errorKind(error));
      }
    }

    const rawTotal = Math.max(counterTotal, topMenuFallback);
    const indexedVagtTotal = sourceRecords.filter(record => record.type === 'vagt').length;
    const vagtFallback = Math.max(0, vagtTotal - indexedVagtTotal);
    const userFallback = counters.brugere;
    const total = incomingTotal + vagtFallback + userFallback;

    return {
      total,
      rawTotal,
      records: recordMap,
      sourceRecords,
      counters: effectiveCounters,
      detailedTotal,
      incomingTotal,
      vagtFallback,
      userFallback,
      topMenuTotal,
      homepageEnriched,
      generalIndex:selectedGeneral.index,
      generalHistorySince:previousState.generalHistorySince || stamp,
      observedAt: Date.now()
    };
  }

  async function refreshMessageEnrichmentIfNeeded(snapshot) {
    if (snapshot.generalIndex) {
      // General-message direction comes from the read-only history, never from a truncated homepage preview.
      const legacy = { ...snapshot };
      delete legacy.generalIndex;
      const hasShiftMessages = snapshot.sourceRecords?.some(record => record.type === 'vagt');
      const enriched = hasShiftMessages ? await refreshMessageEnrichmentIfNeeded(legacy) : snapshot;
      return enrichGeneralMessageHistories({ ...enriched, generalIndex:snapshot.generalIndex });
    }
    if (snapshot.homepageEnriched) return snapshot;
    if (!(snapshot.sourceRecords || Object.values(snapshot.records || {})).some(record => record.unread > 0)
      && !snapshot.rawTotal && !snapshot.total) return snapshot;

    try {
      const homepageDoc = await fetchDocument(ORIGIN + '/index.php?_=' + Date.now());
      const freshPreviews = parseSidebarPreviews(homepageDoc);
      const records = buildMessageRecordMap(
        snapshot.sourceRecords || Object.values(snapshot.records || {}),
        freshPreviews
      );
      const detailedTotal = countUnreadMessageThreads(records);
      const incomingTotal = countIncomingUnreadThreads(records);
      return {
        ...snapshot,
        records,
        detailedTotal,
        incomingTotal,
        homepageEnriched: true,
        total: incomingTotal
          + clampInteger(snapshot.vagtFallback, 0)
          + clampInteger(snapshot.userFallback, 0)
      };
    } catch (error) {
      console.warn('[TP][MSG] Kunne ikke hente frisk beskedoversigt', diagnostics.errorKind(error));
      throw error;
    }
  }
  async function fetchInterestEntriesForShift(shift) {
    const url = INTEREST_DETAIL_URL
      + '&vagt_type=' + encodeURIComponent(shift.type)
      + '&vagt_avail_id=' + encodeURIComponent(shift.id)
      + '&_=' + Date.now();
    let entries = parseInterestDetailHTML(await fetchDocument(url), shift);
    if (entries.length !== shift.count) {
      await sleep(650);
      entries = parseInterestDetailHTML(await fetchDocument(url + '&retry=' + Date.now()), shift);
    }
    if (entries.length !== shift.count) {
      throw new Error('Interesselisten for vagten var ufuldstændig');
    }
    return entries;
  }

  async function expandInterestShift(shift) {
    if (shift.type !== 'multi') return [shift];
    // The group badge counts worker/shift pairs, not the worker cards in its popup.
    const readMembers = async () => {
      const html = await fetchDocument(ORIGIN + '/index.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ page: 'get_multi_vagter', ajax: 'true',
          vagt_avail_multi_id: 'Multi' + shift.id, vikar_id: '0' }).toString()
      });
      return parseInterestOverviewHTML(html);
    };
    let members = await readMembers();
    const complete = value => value.recognized && !value.missingShifts.length && value.total === shift.count
      && value.shifts.every(member => member.type === 'single');
    if (!complete(members)) { await sleep(650); members = await readMembers(); }
    if (!complete(members)) throw new Error('Multivagtens interesser kunne ikke kontrolleres fuldstændigt');
    return members.shifts.map(member => ({ ...member, groupId: String(shift.id) }));
  }

  function interestBelongsToFailedShift(entry, failedShifts) {
    return failedShifts.includes(String(entry?.vagtId))
      || !!(entry?.shift?.groupId && failedShifts.includes(String(entry.shift.groupId)));
  }

  async function fetchInterestSnapshot() {
    const overview = parseInterestOverviewHTML(await fetchDocument(INTEREST_URL + '&_=' + Date.now()));
    if (!overview.recognized) {
      throw new Error('Kunne ikke genkende interessetællerne på siden');
    }
    const previous = loadJson(ST_INT_KEY, getDefaultInterestState());
    const failedShifts = [...overview.missingShifts];
    const expanded = await mapLimit(overview.shifts, INTEREST_DETAIL_CONCURRENCY, async shift => {
      try { return await expandInterestShift(shift); }
      catch (error) {
        failedShifts.push(String(shift.id));
        console.warn('[TP][INT] Bevarer seneste status for multivagt', diagnostics.errorKind(error));
        return [];
      }
    });
    const shifts = new Map();
    let overlap = 0;
    for (const shift of expanded.flat()) {
      const old = shifts.get(String(shift.id));
      if (old && old.count !== shift.count) throw new Error('Modstridende interessetal for samme vagt');
      if (old) overlap += shift.count;
      shifts.set(String(shift.id), { ...old, ...shift, groupId: shift.groupId || old?.groupId });
    }
    // Two bounded stages keep the global request limit intact, also with several groups.
    const nested = await mapLimit([...shifts.values()], INTEREST_DETAIL_CONCURRENCY, async shift => {
      try {
        return await fetchInterestEntriesForShift(shift);
      } catch (error) {
        failedShifts.push(String(shift.id));
        if (shift.groupId && ((previous.baselinePendingShifts || []).includes(shift.groupId)
          || Object.values(previous.pairs || {}).some(entry =>
            entry.shift?.type === 'multi' && String(entry.vagtId) === shift.groupId))) {
          failedShifts.push(shift.groupId);
        }
        console.warn('[TP][INT] Bevarer seneste status for vagt', diagnostics.errorKind(error));
        return [];
      }
    });
    const retained = Object.values(previous.pairs || {}).filter(entry => interestBelongsToFailedShift(entry, failedShifts));
    // Only missing counters need a fallback. Failed details already have a count in overview.total.
    const carried = retained.filter(entry => interestBelongsToFailedShift(entry, overview.missingShifts)
      && !shifts.has(String(entry.vagtId)));
    return {
      total: overview.total - overlap + carried.length,
      pairs: entriesToMap([...retained, ...nested.flat()]),
      failedShifts,
      observedAt: Date.now()
    };
  }

  let leadershipSequence = 0;

  function getLeader() {
    try {
      return JSON.parse(localStorage.getItem(LEADER_KEY) || 'null');
    } catch (_) {
      return null;
    }
  }

  function setLeader(value) {
    try {
      localStorage.setItem(LEADER_KEY, JSON.stringify(value));
    } catch (_) {}
  }

  function hasNewerLeader(leader = getLeader(), time = now()) {
    return !!leader && leader.until > time && compareVersions(TP_VERSION, leader.version || '0') < 0;
  }

  function isLeader() {
    const leader = getLeader();
    return !!(leader && leader.id === TAB_ID && leader.until > now());
  }

  function getLeadershipGeneration() {
    const leader = getLeader();
    return leader?.id === TAB_ID && leader.until > now()
      && typeof leader.generation === 'string' && leader.generation ? leader.generation : null;
  }

  function isCurrentLeadership(generation) {
    return !!generation && getLeadershipGeneration() === generation;
  }

  function writeLeadership(time = now()) {
    const previous = getLeader();
    // A newer tab may have taken responsibility since the previous lease check.
    if (hasNewerLeader(previous, time)) return;
    // Heartbeats retain the fence; reacquisition and legacy leases must create a new one.
    const generation = previous?.id === TAB_ID && previous.until > time
      && typeof previous.generation === 'string' && previous.generation
      ? previous.generation : `${TAB_ID}:${++leadershipSequence}`;
    setLeader({
      id: TAB_ID,
      generation,
      until: time + LEASE_MS,
      ts: time,
      visible: !document.hidden,
      version: TP_VERSION,
      pushReady: !!getUserKey()
    });
  }

  function tryBecomeLeader(preferVisible = !document.hidden) {
    const leader = getLeader();
    const time = now();
    const expired = !leader || clampInteger(leader.until, 0) <= time;
    const versionOrder = leader ? compareVersions(TP_VERSION, leader.version || '0') : 0;
    const visibleTakeover = preferVisible && leader && leader.id !== TAB_ID && leader.visible === false
      && versionOrder >= 0 && (!leader.pushReady || !!getUserKey());
    const newerRuntime = leader && compareVersions(TP_VERSION, leader.version || '0') > 0;
    const pushReadyTakeover = leader && !!getUserKey() && leader.pushReady !== true && versionOrder >= 0;
    if (expired || leader?.id === TAB_ID || visibleTakeover || newerRuntime || pushReadyTakeover) {
      writeLeadership(time);
    }
    return isLeader();
  }

  function heartbeatLeadership() {
    if (isLeader()) {
      writeLeadership();
      if (!isLeader()) return false;
      diagnostics.leadership(true);
      return true;
    }
    const leader = tryBecomeLeader();
    diagnostics.leadership(leader);
    return leader;
  }

  async function withLocalStorageMutex(name, task, stillWaiting) {
    const key = 'tpMutexV1_' + name;
    const token = `${TAB_ID}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    const deadline = Date.now() + MUTEX_WAIT_MS;

    while (Date.now() < deadline) {
      if (stillWaiting && !stillWaiting()) return;
      let current = null;
      try { current = JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) {}
      if (!current || clampInteger(current.until, 0) <= Date.now()) {
        localStorage.setItem(key, JSON.stringify({ token, until: Date.now() + MUTEX_LEASE_MS }));
        await sleep(25 + Math.floor(Math.random() * 35));
        const verified = JSON.parse(localStorage.getItem(key) || 'null');
        if (verified?.token === token && verified.until > Date.now()) {
          const ownsLock = () => {
            const latest = JSON.parse(localStorage.getItem(key) || 'null');
            return latest?.token === token && latest.until > Date.now();
          };
          const renewal = setInterval(() => {
            try {
              if (ownsLock()) {
                localStorage.setItem(key, JSON.stringify({ token, until: Date.now() + MUTEX_LEASE_MS }));
              }
            } catch (_) {}
          }, MUTEX_LEASE_MS / 3);
          try {
            return await task(ownsLock);
          } finally {
            clearInterval(renewal);
            try {
              const latest = JSON.parse(localStorage.getItem(key) || 'null');
              if (latest?.token === token) localStorage.removeItem(key);
            } catch (_) {}
          }
        }
      }
      await sleep(40 + Math.floor(Math.random() * 60));
    }
    if (stillWaiting && !stillWaiting()) return;
    console.warn('[TP] Springer en poll over, fordi flerfanelåsen var optaget:', name);
    diagnostics.record('lock','error',{outcome:'timeout'},true);
    return undefined;
  }

  async function withCrossTabProcessLock(name, task) {
    const bounded = name === 'incoming-call-queue' || name === 'mail-state';
    const generation = bounded && getLeadershipGeneration();
    const wall = bounded && Date.now(), tick = bounded && globalThis.performance?.now();
    const timing = diagnostics.lockTiming?.(name);
    const finishWait = diagnostics.begin('lock', 1000, 'wait');
    let waiting = true, started = false, timer, controller, releaseWait;
    function finish(outcome,error) {
      if (!waiting) return;
      waiting = false;
      if (timer !== undefined) clearTimeout(timer);
      if (outcome === 'timeout' || outcome === 'cancelled') releaseWait?.();
      timing?.(outcome);
      finishWait(error);
    }
    // A suspended tab may receive the grant before its delayed timer runs.
    function stillWaiting() {
      if (!waiting) return false;
      if (bounded && (Date.now()-wall >= MUTEX_WAIT_MS || globalThis.performance?.now()-tick >= MUTEX_WAIT_MS)) {
        finish('timeout',new Error('Timeout'));
      } else if (generation && !isCurrentLeadership(generation)) {
        finish('cancelled',new Error('Lost leadership'));
      }
      return waiting;
    }
    function start(outcome,owns) {
      if (!stillWaiting()) return;
      started = true;
      finish(outcome);
      return task(owns);
    }
    async function acquire() {
      let web = true;
      try {
        if (globalThis.navigator?.locks?.request) {
          const options = {mode:'exclusive'};
          if (bounded && typeof AbortController === 'function') {
            controller = new AbortController();
            options.signal = controller.signal;
          }
          const result = await globalThis.navigator.locks.request('ajourcare-temponizer-' + name,options,
            () => web ? start('acquired',()=>true) : undefined);
          if (!started) return finish('failed',new Error('No grant'));
          return result;
        }
      } catch (error) {
        if (started) throw error;
        if (!stillWaiting()) return;
        if (bounded && error?.name === 'AbortError') return finish('cancelled',error);
        diagnostics.record('lock', 'error', { outcome:'fallback' }, true);
        console.warn('[TP] Browserens flerfanelås fejlede; bruger lokal reserve.', diagnostics.errorKind(error));
      } finally { web = false; }
      try {
        const result = await withLocalStorageMutex(name,owns=>start('fallback',owns),bounded ? stillWaiting : undefined);
        if (waiting) finish('failed',new Error('Timeout'));
        return result;
      } catch (error) {
        finish('failed',error);
        throw error;
      }
    }
    if (!bounded) return acquire();
    // Abort the browser request, but release this poll even if the manager
    // ignores AbortSignal. Never time out work that already owns the lock.
    const deadline = new Promise(resolve=>{
      releaseWait = resolve;
      timer = setTimeout(()=>{
        if (!waiting) return;
        finish('timeout',new Error('Timeout'));
        controller?.abort();
      },MUTEX_WAIT_MS);
    });
    return Promise.race([acquire(),deadline]);
  }

  function takeChannelLock(kind) {
    const keys = ['tpPushLockV2_' + kind, 'tpPushLock_' + kind];
    try {
      const time = Date.now();
      for (const key of keys) {
        const lock = JSON.parse(localStorage.getItem(key) || '{"t":0}');
        if (time - clampInteger(lock.t, 0) < LOCK_MS) return false;
      }
      const value = JSON.stringify({ t: time, id: TAB_ID });
      for (const key of keys) localStorage.setItem(key, value);
      return true;
    } catch (_) {
      return true;
    }
  }

  // A read-only release indicator. Only Tampermonkey handles installation.
  function createUpdateNotice(paint) {
    const cacheKey='tpUpdateCheckV1', activeKey='tpUpdateRuntimeV1', signal='tpUpdateChangedV1';
    const hour=3600000, day=24*hour, retry=300000;
    const valid=v=>typeof v==='string' && /^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(v);
    const fresh=(at,ttl)=>Number.isSafeInteger(at) && at<=Date.now() && Date.now()-at<ttl;
    let started=false, checking=false, local=null, previous='';

    // Only the leading metadata block at the fixed update address is trusted.
    // The host may ignore Range and send the entire script. Never evaluate it.
    function publishedVersion(response) {
      if (![200,206].includes(response?.status) || response.finalUrl!==SCRIPT_RAW_URL ||
          typeof response.responseText!=='string') return '';
      const lines=response.responseText.slice(0,4096).replace(/^\uFEFF/,'').split(/\r?\n/);
      if (lines.shift()!=='// ==UserScript==') return '';
      const fields=new Map();
      for (const line of lines) {
        if (line==='// ==/UserScript==') {
          return fields.get('name')==='Temponizer -> Pushover + Toast + Mail + SMS + Quick "Intet Svar" (AjourCare)' &&
            fields.get('namespace')==='ajourcare.dk' && fields.get('downloadURL')===SCRIPT_RAW_URL &&
            fields.get('updateURL')===SCRIPT_RAW_URL && valid(fields.get('version')) ? fields.get('version') : '';
        }
        if (!line.startsWith('//')) return '';
        const match=line.match(/^\/\/\s+@(name|namespace|version|downloadURL|updateURL)\s+(.+)$/);
        if (!match) continue;
        if (fields.has(match[1])) return '';
        fields.set(match[1],match[2].trim());
      }
      return '';
    }

    function read(key) {
      try { return GM_getValue(key,null); } catch { return null; }
    }
    function write(key,row) {
      try {
        GM_setValue(key,row);
        // Only a wake-up signal is public. Re-read the userscript's private value.
        localStorage.setItem(signal,row.at+':'+(row.order||0));
      } catch { /* Keep the result in this tab when storage is disabled. */ }
    }
    function snapshot() {
      const row=read(cacheKey);
      if (!fresh(local?.at,day)) local=null;
      if (!fresh(row?.at,day) || !Number.isSafeInteger(row.order) || row.order<1 || local?.at>row.at ||
          (local?.at===row.at && local.order>row.order)) return local;
      const evidence=valid(row.latest) && Number.isSafeInteger(row.verified) && row.verified<=row.at;
      if (row.ok===true && evidence && row.verified===row.at ||
          row.ok===false && (evidence || row.latest==='' && row.verified===null)) local=row;
      return local;
    }
    // Two tabs may start manual checks in the same clock tick. A simultaneous
    // failure or older version must not mask a successful reply. A subsequent
    // explicit check that already saw that reply is still allowed to refresh it.
    function remember(at,before,latest) {
      const prior=snapshot();
      if (prior?.at>at) return;
      const order=prior?.at===at ? prior.order : 0;
      const concurrent=order>(before?.at===at ? before.order : 0);
      if (concurrent && prior.ok && (!latest || compareVersions(prior.latest,latest)>=0)) return;
      local={at,order:order+1,ok:!!latest,latest:latest||prior?.latest||'',verified:latest?at:prior?.verified??null};
      write(cacheKey,local);
    }
    function sync() {
      const row=snapshot(), active=read(activeKey);
      const known=valid(row?.latest) && fresh(row.verified,day) ? row.latest : '';
      const newer=known && compareVersions(known,TP_VERSION)>0;
      const installed=typeof GM_info==='object' && GM_info?.script?.version;
      const running=valid(installed) && compareVersions(installed,TP_VERSION)>0 ? installed :
        fresh(active?.at,day) && valid(active.version) && compareVersions(active.version,TP_VERSION)>0 ? active.version : '';
      let latest=newer?known:'', state='idle';
      if (running && (!newer || compareVersions(running,known)>=0)) {state='reload';latest=running;}
      else if (checking) state='checking';
      else if (row && !row.ok) state='error';
      else if (newer) state='available';
      else if (known && fresh(row.at,hour)) {
        latest=known;state=compareVersions(known,TP_VERSION)===0?'current':'ahead';
      }
      const signature=state+'|'+latest;
      if (signature!==previous) {previous=signature;paint({state,version:TP_VERSION,latest});}
      return state;
    }

    // Do not use gmGET for this external check. It includes credentials, and
    // Tampermonkey's anonymous fetch needs its own timeout in Chromium.
    async function check() {
      if (checking) return;
      const at=Date.now(), before=snapshot();
      checking=true;sync();
      const finish=diagnostics.begin('update',3000,'request');
      let request,timer;
      try {
        const response=await new Promise((resolve,reject)=>{
          const fail=()=>reject(new Error('Update unavailable'));
          timer=setTimeout(()=>{fail();try { request?.abort(); } catch {}},FETCH_TIMEOUT_MS);
          request=GM_xmlhttpRequest({
            method:'GET',url:SCRIPT_RAW_URL,anonymous:true,redirect:'error',timeout:FETCH_TIMEOUT_MS,
            headers:{Range:'bytes=0-4095','Cache-Control':'no-cache'},
            onload:resolve,onerror:fail,onabort:fail,ontimeout:fail
          });
        });
        const latest=publishedVersion(response);
        if (!latest) throw new Error('Invalid update metadata');
        finish(null,{httpStatus:response.status});
        remember(at,before,latest);
      } catch {
        finish(new Error('Update unavailable'));
        remember(at,before,'');
      } finally {
        clearTimeout(timer);
        checking=false;sync();
      }
    }

    function due() {
      const row=snapshot();
      return !fresh(row?.at,row?.ok?hour:retry);
    }
    function tick() {
      if (document.hidden || checking || sync()==='reload' || !due() || !isLeader()) return;
      // Recheck after acquiring the lock for simultaneous leadership changes.
      withCrossTabProcessLock('update-notice',()=>{
        if (!checking && !document.hidden && isLeader() && due()) return check();
      }).catch(()=>{ /* The manual check remains available. */ });
    }
    function start() {
      if (started) return;
      started=true;
      const active=read(activeKey);
      if (!fresh(active?.at,day) || !valid(active.version) || compareVersions(TP_VERSION,active.version)>0)
        write(activeKey,{version:TP_VERSION,at:Date.now()});
      sync();
      window.addEventListener('storage',e=>{if(e.key===signal)sync();});
      document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync();});
      setTimeout(tick,15000);
      setInterval(tick,60000);
    }
    return {start,check,sync};
  }
  function setBadge(element, count) {
    if (!element) return;
    const value = clampInteger(count, 0);
    if (element.textContent !== String(value)) element.textContent = String(value);
    element.style.opacity = value > 0 ? '1' : '.45';
  }

  function messageBadgeTotal(state) {
    // Hidden conversations still participate in delivery, but not the active inbox badge.
    const hiddenIncoming = Object.values(state?.records || {})
      .filter(record => record.hidden && isIncomingMessageRecord(record)).length;
    return Math.max(0, clampInteger(state?.total, 0) - hiddenIncoming);
  }

  function updateMessageBadge(total) {
    setBadge(document.getElementById('tpMsgCountBadge'), total);
  }

  function updateInterestBadge(total) {
    setBadge(document.getElementById('tpIntCountBadge'), total);
  }

  function readPendingDeliveries(skipReceipts = false) {
    let available = true;
    try {
      const jobs = getNotificationOutbox(skipReceipts, () => { available = false; })
        .filter(job => !['sent', 'cancelled'].includes(job.status));
      return {jobs, available, inaccessible:false};
    } catch (_) {
      // One failed enumeration does not prove that the profile has lost storage.
      try { localStorage.getItem('tpPushEnableMsg'); }
      catch (_) { return {jobs:[], available:false, inaccessible:true}; }
      return {jobs:[], available:false, inaccessible:false};
    }
  }

  const DRIFT_OUTAGE_MS = 5 * 60 * 1000;
  const DRIFT_MAX_GAP_MS = 120000;
  let driftWatchStarted = 0, lastDriftPaint = 0;
  const lastUsablePoll = {msg:0, int:0};
  const missingPushKeyAction = 'Angiv din Pushover-nøgle i indstillingerne.';

  function observedInDrift(at, time) {
    return !!driftWatchStarted && at >= driftWatchStarted && at <= time &&
      !document.hidden && time >= lastDriftPaint && time - lastDriftPaint <= DRIFT_MAX_GAP_MS;
  }

  function recentPollFailure(state, time, observed = false) {
    return state.error && !state.partial && Number.isSafeInteger(state.checkedAt) &&
      state.checkedAt > 0 && state.checkedAt <= time &&
      (time - state.checkedAt <= DRIFT_MAX_GAP_MS || (observed && observedInDrift(state.checkedAt,time)));
  }

  function pollFailureStart(state, time, observed = false) {
    return recentPollFailure(state, time, observed) && Number.isSafeInteger(state.failureSince) &&
      state.failureSince > 0 && state.failureSince <= state.checkedAt ? state.failureSince : 0;
  }

  // Share two timestamps in memory only. Never compete for the space needed
  // by a sending marker or receipt. Delivery does not depend on the channel.
  let queueHealthChannel, queueFailure = null;
  function currentQueueFailure(time, state = queueFailure) {
    return Number.isSafeInteger(state?.since) && Number.isSafeInteger(state.at) && state.since > 0 &&
      state.since <= state.at && state.at <= time && time - state.at <= DRIFT_MAX_GAP_MS ? state : null;
  }

  function initQueueHealthChannel() {
    if (queueHealthChannel !== undefined) return;
    try {
      queueHealthChannel = new BroadcastChannel('tpDriftQueueHealthV1');
      queueHealthChannel.onmessage = ({data}) => {
        const time = now();
        if (!Number.isSafeInteger(data?.at) || data.at > time || time - data.at > DRIFT_MAX_GAP_MS ||
            data.at < (queueFailure?.at || 0) || (data.since !== 0 && !currentQueueFailure(time,data))) return;
        const before = queueFailure;
        queueFailure = data.since ? {since:data.since,at:data.at} : null;
        if (queueFailure || before) paintPollingHealth();
      };
    } catch (_) { queueHealthChannel = null; }
  }

  function observeOutboxPass(failed) {
    if (!failed && !queueFailure) return;
    const time = now(), previous = currentQueueFailure(time);
    if (failed && previous && time - previous.at < 15000 && (previous.at - previous.since >= DRIFT_OUTAGE_MS ||
        time - previous.since < DRIFT_OUTAGE_MS)) return;
    queueFailure = failed ? {since:previous?.since || time,at:time} : null;
    initQueueHealthChannel();
    try { queueHealthChannel?.postMessage(queueFailure || {since:0,at:time}); } catch (_) {}
  }

  let setupFailureSince = 0, setupFailureRetry = 0;
  function setupOutage(retry,time) {
    // Only a new retry deadline proves another unsuccessful setup read.
    if (!retry || retry < setupFailureRetry || retry - setupFailureRetry > DRIFT_MAX_GAP_MS ||
        time - retry > DRIFT_MAX_GAP_MS) setupFailureSince = retry;
    setupFailureRetry = retry;
    return retry - setupFailureSince >= DRIFT_OUTAGE_MS;
  }

  function pushSetupAction(job, time) {
    if (job.status !== 'waiting' || typeof job.reason !== 'string' || job.createdAt > time ||
        time - job.createdAt > 86400000 || !['tpPushEnableMsg','tpPushEnableInt',TP_MAIL_PUSH.key].includes(job.enableKey)) return '';
    let action = '';
    if (job.reason === 'Pushover-nøgle mangler' && !getUserKey()) action = missingPushKeyAction;
    else if (job.reason.startsWith('PushoverSetup mangler')) action = 'Pushover er sat på pause. Kontakt den ansvarlige for opsætningen.';
    else if (job.reason.includes('Log ind på SharePoint')) action = 'Log ind på SharePoint for at aktivere Pushover.';
    if (!action) return '';
    try { return outboxChoice(job) ? action : ''; } catch (_) { return ''; }
  }

  // Only an active block can interrupt work. An individual delivery outcome
  // (including unknown, expired and blocked) belongs in the manual details.
  function criticalDriftIssues(pending, failures = criticalRuntimeFailures()) {
    const time = now(), issues = [];
    if (criticalPhoneIssue) issues.push('Telefon · ' + criticalPhoneIssue);
    const mail = criticalMailIssue();
    if (mail) issues.push(mail);
    for (const item of failures) issues.push(item.label + ' er stoppet. Genindlæs siden.');
    if (pending.inaccessible) issues.push('Afsendelseskøen kan ikke læses. Genindlæs siden.');
    const queue = currentQueueFailure(time);
    if (queue && queue.at - queue.since >= DRIFT_OUTAGE_MS) issues.push('Pushover-køen er stoppet. Genindlæs siden.');
    let setupRetry = 0;
    for (const job of pending.jobs) {
      const action = pushSetupAction(job,time);
      if (action && !issues.includes(action)) issues.push(action);
      if (!action && job.status === 'waiting' && typeof job.reason === 'string' && job.reason.includes('Pushover-opsætning') &&
          Number.isSafeInteger(job.nextAttemptAt) && job.nextAttemptAt <= time + 60000) {
        setupRetry = Math.max(setupRetry,job.nextAttemptAt);
      }
    }
    if (setupOutage(setupRetry,time)) issues.push('Pushover-opsætningen kan ikke hentes. Kontrollér adgangen til SharePoint.');
    for (const [kind,label] of [['msg','Beskeder'],['int','Interesser']]) {
      const state = loadJson('tpPollHealthV1_' + kind, {}) || {};
      const since = pollFailureStart(state, time, true);
      const checked = Number.isSafeInteger(state.checkedAt) && state.checkedAt <= time ? state.checkedAt : 0;
      if (!state.error || state.partial) lastUsablePoll[kind] = checked;
      if (recentPollFailure(state,time,true) && state.error === 'Log ind på Temponizer igen') {
        issues.push(label + ' · Log ind på Temponizer igen.');
      } else if ((since && checked - since >= DRIFT_OUTAGE_MS) ||
          (observedInDrift(driftWatchStarted,time) && time - Math.max(driftWatchStarted,lastUsablePoll[kind]) >= DRIFT_OUTAGE_MS)) {
        issues.push(label + ' har ikke kunnet kontrolleres i fem minutter. Genindlæs siden.');
      }
    }
    return issues;
  }

  function paintPollingHealth() {
    const indicator = document.getElementById('tpPollingHealth');
    if (!indicator) return;
    initQueueHealthChannel();
    // Time asleep, away from the tab or before startup is not evidence of a stopped reader.
    const time = now();
    if (document.hidden || time < lastDriftPaint || time - lastDriftPaint > DRIFT_MAX_GAP_MS) {
      driftWatchStarted = 0;
      lastUsablePoll.msg = lastUsablePoll.int = 0;
    }
    if (!document.hidden && !driftWatchStarted) driftWatchStarted = time;
    lastDriftPaint = time;
    const failures = criticalRuntimeFailures();
    const phone = !!criticalPhoneIssue || failures.some(item =>
      item.label === runtimeFeatures.phone || item.label === runtimeFeatures.receiver);
    const issues = criticalDriftIssues(readPendingDeliveries(true), failures);
    const title = ['Drift og notifikationer', ...issues].join('\n');
    const dialog = document.getElementById('tpDeliveryStatus');
    if (dialog?.open) paintDriftActions(dialog,issues);
    if (indicator.dataset.phoneCritical !== String(phone)) indicator.dataset.phoneCritical = String(phone);
    if (indicator.title === title) return;
    indicator.textContent = issues.length ? '!' : '·';
    indicator.dataset.state = issues.length ? 'warning' : 'ok';
    indicator.title = title;
    indicator.setAttribute('aria-label', title);
  }

  function setPollingHealth(kind, error = '', partial = false) {
    const key = 'tpPollHealthV1_' + kind;
    const previous = loadJson(key, {}) || {};
    const checkedAt = now();
    saveJson(key, { error, partial: !!partial, checkedAt, lastSuccess: error ? previous.lastSuccess || 0 : checkedAt,
      ...(error && !partial ? {failureSince:pollFailureStart(previous, checkedAt) || checkedAt} : {}) });
    paintPollingHealth();
  }

  function pollingFailureText(error) {
    const kind = diagnostics.errorKind(error);
    if (kind === 'login') return 'Log ind på Temponizer igen';
    if (kind === 'timeout') return 'Temponizer svarer for langsomt; prøver igen';
    if (kind === 'network') return 'Netværksfejl; prøver igen';
    if (kind === 'http') return 'Temponizer returnerede en serverfejl; prøver igen';
    return 'Oplysninger kunne ikke bekræftes; seneste status bevares';
  }
  function getDefaultMessageState() {
    return { initialized: false, total: 0, rawTotal: 0, records: {}, pending: [], seen: {}, lastPush: 0, genericSequence: 0 };
  }

  function getDefaultInterestState() {
    return { initialized: false, total: 0, pairs: {}, pending: [], lastPush: 0, baselinePendingShifts: [], eventSequence: 0 };
  }

  function notificationDeliveryId(kind, notification, eventIds = []) {
    const ids = Array.from(new Set((eventIds || []).map(normalizeText).filter(Boolean))).sort();
    const source = ids.length ? [kind, ids.join('|')].join('\u001f')
      : [kind, normalizeText(notification?.title), normalizeText(notification?.body)].join('\u001f');
    let hash = 2166136261;
    for (let index = 0; index < source.length; index += 1) {
      hash ^= source.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return `${kind}:${(hash >>> 0).toString(36)}:${source.length}`;
  }

  function takeNotificationDeliveryLock(kind, notification, eventIds = [], time = Date.now()) {
    const deliveryId = notificationDeliveryId(kind, notification, eventIds);
    const oldest = time - NOTIFICATION_DELIVERY_TTL_MS;
    const saved = loadJson(NOTIFICATION_DELIVERY_KEY, {});
    const recent = Object.fromEntries(Object.entries(saved && typeof saved === 'object' ? saved : {})
      .map(([id, timestamp]) => [id, clampInteger(timestamp, 0)])
      .filter(([id, timestamp]) => !!id && timestamp >= oldest)
      .sort((left, right) => right[1] - left[1])
      .slice(0, NOTIFICATION_DELIVERY_LIMIT));
    if (recent[deliveryId]) return false;
    recent[deliveryId] = time;
    saveJson(NOTIFICATION_DELIVERY_KEY, recent);
    return true;
  }

  function bindPushChoice(events, enableKey) {
    if (!events.length) return events;
    // null = push was off. An empty id retains the existing wait for the first key.
    const pushRecipient = localStorage.getItem(enableKey) === 'true' ? pushRecipientId() : null;
    return events.map(event => ({ ...event, pushRecipient }));
  }

  function dispatchNotification(kind, enableKey, notification, eventIds, events, recipient) {
    // Pending events from older versions have no proof of opt-in. Keep local display.
    if (typeof recipient === 'string' && localStorage.getItem(enableKey) === 'true') {
      enqueueNotification(kind, enableKey, notification, eventIds, events, recipient);
    }
    if (recipient && recipient !== pushRecipientId()) return false;
    if (!takeNotificationDeliveryLock(kind, notification, eventIds)) {
      diagnostics.record(kind === 'msg' ? 'messages' : 'interest', 'skip', { outcome:'duplicate' });
      console.info('[TP] Ignorerer en allerede leveret notifikation:', kind);
      return false;
    }
    showToast(notification.toast);
    broadcastToast(kind, notification.toast);
    return true;
  }

  // Keep the entire batch pending until the outbox or local delivery lock exists.
  // A crash before cleanup must not merge an already queued batch with new events.
  function recoverPendingEvents(state) {
    const pending = Array.isArray(state.pending) ? state.pending : [];
    if (!state.dispatching) return pending;
    const batches = Array.isArray(state.dispatching) ? state.dispatching : [state.dispatching];
    const queued = new Set();
    for (const batch of batches) {
      if (!batch?.id || !Array.isArray(batch.ids)) continue;
      if (localStorage.getItem(OUTBOX_PREFIX + batch.id) === null &&
          !loadJson(NOTIFICATION_DELIVERY_KEY, {})?.[batch.id]) continue;
      for (const id of batch.ids) queued.add(id);
    }
    return pending.filter(event => !queued.has(event.eventId));
  }

  function dispatchPending(key, state, kind, enableKey, events, format) {
    // A restart may bring fresh events for a different recipient into the same poll.
    const groups = new Map();
    for (const event of events) {
      const recipient = event.pushRecipient ?? null;
      if (!groups.has(recipient)) groups.set(recipient, []);
      groups.get(recipient).push(event);
    }
    const dispatching = Array.from(groups, ([recipient, group]) => {
      const ids = group.map(event => event.eventId);
      return { id:notificationDeliveryId(kind, null, ids), ids, recipient };
    });
    const value = JSON.stringify({ ...state, dispatching });
    try {
      localStorage.setItem(key, value);
      if (localStorage.getItem(key) !== value) throw new Error('Afventende hændelser kunne ikke gemmes');
    } catch (error) {
      runtimeGuard.fail('storage');
      throw error;
    }
    for (const { ids, recipient } of dispatching) {
      const group = groups.get(recipient);
      dispatchNotification(kind, enableKey, format(group), ids, group, recipient);
    }
    const queued = new Set(events.map(event => event.eventId));
    return state.pending.filter(event => !queued.has(event.eventId));
  }

  function processMessageSnapshot(snapshot) {
    const state = { ...getDefaultMessageState(), ...loadJson(ST_MSG_KEY, getDefaultMessageState()) };
    state.records = state.records && typeof state.records === 'object' ? state.records : {};
    state.pending = recoverPendingEvents(state);
    const observedAt = Date.now();
    let seen = rememberMessageRecords(
      pruneSeenMessageEvents(state.seen, observedAt),
      state.records,
      observedAt
    );

    if (!state.initialized) {
      seen = rememberMessageRecords(seen, snapshot.records, observedAt);
      saveJson(ST_MSG_KEY, {
        initialized: true,
        total: snapshot.total,
        rawTotal: clampInteger(snapshot.rawTotal, snapshot.total),
        userFallback: snapshot.userFallback,
        records: snapshot.records,
        pending: [],
        seen,
        lastPush: 0,
        genericSequence: 0,
        generalIndex:snapshot.generalIndex, generalHistorySince:snapshot.generalHistorySince
      });
      updateMessageBadge(messageBadgeTotal(snapshot));
      return { baseline: true, events: [] };
    }

    let events = diffMessageThreads(state.records, snapshot.records)
      .filter(event => event.kind !== 'thread' || isIncomingMessageRecord(event.record));
    const detailedDelta = events.reduce((sum, event) => sum + event.delta, 0);
    // Reconfirming the same dated message after a timeout is not new counter activity.
    const restoredKnownThreads = Object.values(snapshot.records || {}).filter(record => {
      const previous = state.records[record.key];
      return record.messageIdentity && record.messageIdentity === previous?.messageIdentity
        && isIncomingMessageRecord(record) && !isIncomingMessageRecord(previous);
    }).length;
    // Older snapshots stored only the aggregate. Compare that once before separating user messages.
    const separateUsers = Number.isSafeInteger(snapshot.userFallback) && Number.isSafeInteger(state.userFallback);
    const previousTotal = clampInteger(state.total, 0);
    let genericSequence = clampInteger(state.genericSequence, 0);
    function addGeneric(delta, key, target) {
      if (snapshot.rawTotal === 0 || delta <= 0) return;
      genericSequence += 1;
      events.push({
        kind: 'generic',
        key,
        eventId: `generic:${genericSequence}:${snapshot.total}:${previousTotal}`,
        delta,
        targetTotal: snapshot.total,
        ...target,
        text: delta === 1 ? 'Ny ulæst besked' : `${delta} nye ulæste beskeder`
      });
    }
    const userDelta = separateUsers ? snapshot.userFallback - state.userFallback : 0;
    if (separateUsers) addGeneric(userDelta, `generic:users:${snapshot.userFallback}`, { targetUsers:snapshot.userFallback });
    const otherDelta = snapshot.total - previousTotal - userDelta - restoredKnownThreads - detailedDelta;
    const targetOther = snapshot.total - snapshot.userFallback;
    if (separateUsers) addGeneric(otherDelta, `generic:other:${targetOther}`, { targetOther });
    else addGeneric(otherDelta, `generic:${snapshot.total}`, {});

    const historySince = snapshot.generalHistorySince || 0;
    events = events.filter(event => {
      const record = event.record;
      const baselineHistory = record?.messageIdentity && record.messageAt <= historySince;
      // History timestamps have minute precision; a verified index advance can be newer than the baseline.
      const advancedInBaselineMinute = record?.historyAfterBaseline === true
        && record.messageAt >= Math.floor(historySince / 60000) * 60000;
      return !seen[event.eventId] && (!baselineHistory || advancedInBaselineMinute);
    });
    for (const event of events) seen[event.eventId] = observedAt;
    seen = rememberMessageRecords(seen, snapshot.records, observedAt);

    let pending = prunePendingMessageEvents(state.pending, snapshot.records, snapshot.total, snapshot.rawTotal, snapshot.userFallback);
    pending = mergePendingEvents(pending, bindPushChoice(events, 'tpPushEnableMsg'));
    let lastPush = clampInteger(state.lastPush, 0);
    let queued = [];

    const next = {
      initialized: true,
      total: snapshot.total,
      rawTotal: clampInteger(snapshot.rawTotal, snapshot.total),
      userFallback: snapshot.userFallback,
      records: snapshot.records,
      pending,
      seen,
      lastPush,
      genericSequence,
      generalIndex:snapshot.generalIndex, generalHistorySince:snapshot.generalHistorySince
    };
    const ready = pending.filter(event => event.kind === 'generic' || isIncomingMessageRecord(snapshot.records?.[event.key]));
    if (ready.length && Date.now() - lastPush > SUPPRESS_MS && takeChannelLock('msg')) {
      pending = dispatchPending(ST_MSG_KEY, next, 'msg', 'tpPushEnableMsg', ready, formatMessageNotification);
      queued = ready;
      lastPush = Date.now();
    }

    saveJson(ST_MSG_KEY, { ...next, pending, lastPush });
    updateMessageBadge(messageBadgeTotal(snapshot));
    return { baseline: false, events, queued, pending };
  }

  function processInterestSnapshot(snapshot) {
    const state = { ...getDefaultInterestState(), ...loadJson(ST_INT_KEY, getDefaultInterestState()) };
    state.pairs = state.pairs && typeof state.pairs === 'object' ? state.pairs : {};
    state.pending = recoverPendingEvents(state);

    if (!state.initialized) {
      saveJson(ST_INT_KEY, {
        initialized: true,
        total: snapshot.total,
        pairs: snapshot.pairs,
        pending: [],
        failedShifts: snapshot.failedShifts || [],
        baselinePendingShifts: snapshot.failedShifts || [],
        eventSequence: 0,
        lastPush: 0
      });
      updateInterestBadge(snapshot.total);
      return { baseline: true, events: [] };
    }

    const baselinePendingShifts = Array.isArray(state.baselinePendingShifts) ? state.baselinePendingShifts : [];
    let eventSequence = clampInteger(state.eventSequence, 0);
    const events = diffInterestPairs(state.pairs, snapshot.pairs)
      .filter(event => !interestBelongsToFailedShift(event.entry, baselinePendingShifts))
      .map(event => ({ ...event, eventId: `${event.key}:occurrence:${++eventSequence}` }));
    // The source only timestamps to the minute. Carry the occurrence until a confirmed withdrawal.
    const occurrences = new Map(events.map(event => [event.key, event.eventId]));
    const pairs = Object.fromEntries(Object.entries(snapshot.pairs).map(([key, entry]) => {
      const occurrenceId = occurrences.get(key) || state.pairs[key]?.occurrenceId;
      return [key, occurrenceId ? { ...entry, occurrenceId } : entry];
    }));
    let pending = prunePendingInterestEvents(state.pending, pairs);
    pending = mergePendingEvents(pending, bindPushChoice(events, 'tpPushEnableInt'));
    let lastPush = clampInteger(state.lastPush, 0);
    let queued = [];

    const next = {
      initialized: true,
      total: snapshot.total,
      pairs,
      failedShifts: snapshot.failedShifts || [],
      baselinePendingShifts: baselinePendingShifts.filter(id => (snapshot.failedShifts || []).includes(id)),
      eventSequence,
      pending,
      lastPush
    };
    const ready = pending.filter(event => !interestBelongsToFailedShift(pairs[event.key], snapshot.failedShifts || []));
    if (ready.length && Date.now() - lastPush > SUPPRESS_MS && takeChannelLock('int')) {
      pending = dispatchPending(ST_INT_KEY, next, 'int', 'tpPushEnableInt', ready, formatInterestNotification);
      queued = ready;
      lastPush = Date.now();
    }

    saveJson(ST_INT_KEY, { ...next, pending, lastPush });
    updateInterestBadge(snapshot.total);
    return { baseline: false, events, queued, pending };
  }

  async function pollMessages() {
    const generation = getLeadershipGeneration();
    if (!generation || messagePollInFlight) {
      diagnostics.record('messages','skip',{outcome:messagePollInFlight ? 'inflight' : 'follower'});
      return;
    }
    const finish = diagnostics.begin('messages', 5000);
    let pollError = null;
    messagePollInFlight = true;
    try {
      const snapshot = await fetchMessageSnapshot();
      if (!isCurrentLeadership(generation)) return;
      const enriched = await refreshMessageEnrichmentIfNeeded(snapshot);
      if (!isCurrentLeadership(generation)) return;
      await withCrossTabProcessLock('message-state', async () => {
        if (!isCurrentLeadership(generation)) return;
        const processed = diagnostics.begin('messages', 100, 'processing');
        const result = processMessageSnapshot(enriched);
        processed(null, {count:Object.keys(enriched.records || {}).length});
        const unresolved = hasUnresolvedGeneralDirection(enriched.records);
        diagnostics.record('messages','snapshot',{outcome:unresolved ? 'partial' : result.baseline ? 'baseline' : 'ok',count:result.events.length,pending:result.pending?.length || 0},
          lastMessagePartialState !== unresolved || result.events.length > 0);
        lastMessagePartialState = unresolved;
        setPollingHealth('msg', unresolved
          ? 'Retningen på nogle generelle beskeder kunne ikke bekræftes' : '', true);
      });
    } catch (error) {
      pollError = error;
      console.warn('[TP][ERR][MSG]', diagnostics.errorKind(error));
      if (isCurrentLeadership(generation)) setPollingHealth('msg', pollingFailureText(error));
    } finally {
      messagePollInFlight = false;
      finish(pollError);
    }
  }

  async function pollInterest() {
    const generation = getLeadershipGeneration();
    if (!generation || interestPollInFlight) {
      diagnostics.record('interest','skip',{outcome:interestPollInFlight ? 'inflight' : 'follower'});
      return;
    }
    const finish = diagnostics.begin('interest', 5000);
    let pollError = null;
    interestPollInFlight = true;
    try {
      const snapshot = await fetchInterestSnapshot();
      if (!isCurrentLeadership(generation)) return;
      await withCrossTabProcessLock('interest-state', async () => {
        if (!isCurrentLeadership(generation)) return;
        const processed = diagnostics.begin('interest', 100, 'processing');
        const result = processInterestSnapshot(snapshot);
        processed(null, {count:Object.keys(snapshot.pairs || {}).length});
        diagnostics.record('interest','snapshot',{outcome:snapshot.failedShifts?.length ? 'partial' : result.baseline ? 'baseline' : 'ok',count:result.events.length,pending:result.pending?.length || 0},!!snapshot.failedShifts?.length || result.events.length > 0);
        setPollingHealth('int', snapshot.failedShifts?.length ? 'Nogle vagter kunne ikke kontrolleres' : '', true);
      });
    } catch (error) {
      pollError = error;
      console.warn('[TP][ERR][INT]', diagnostics.errorKind(error));
      if (isCurrentLeadership(generation)) setPollingHealth('int', pollingFailureText(error));
    } finally {
      interestPollInFlight = false;
      finish(pollError);
    }
  }
  // Only transient reads are labelled as retrying. Writes keep their own error policy.
  function temporaryReadError(error) {
    return !isIncomingCallLoginError(error) && (diagnostics.errorKind(error) === 'timeout' ||
      error?.transportUnavailable === true || [408,425,429].includes(error?.status) ||
      (error?.status >= 500 && error?.status < 600));
  }

  // One ordinary poll may request GM's fetch transport after a silent timeout.
  // Phone identity and queue form one channel. No cross-tab state or replay.
  const phoneReadRoute = {active:0, eligibleUntil:0, blockedUntil:0};
  const mailReadRoute = {active:0, eligibleUntil:0, blockedUntil:0};
  function automaticReadRoute(options,step) {
    if (options.spAuto!==true || options.spManual || (options.method && options.method!=='GET') || options.data!=null ||
        !step || step!==options.trace?.step) return;
    try {
      if (typeof annualTransportSupported!=='function' || !annualTransportSupported()) return;
      const url = new URL(options.url);
      if (url.username || url.password || url.hash || url.origin!=='https://vipvikaraps.sharepoint.com') return;
      const path = url.origin+url.pathname;
      const params = url.searchParams;
      if (step==='account' && path===TP_CALL_QUEUE.spSite+'/_api/web/currentuser' &&
          url.search==='?$select=Email') return phoneReadRoute;
      const filter = params.get('$filter');
      if (params.getAll('$filter').length!==1) return;
      if (step==='queue' && path===incomingCallQueueListBaseUrl()+'/items' &&
          params.get('$top')===String(TP_CALL_QUEUE.batchSize) &&
          /^RecipientEmail eq '(?:[^']|'')+'(?: and Id gt \d+)?$/.test(filter)) return phoneReadRoute;
      if (step==='mail' && path===spListBaseUrl()+'/items' && filter==="Title eq '"+TP_MAIL_PUSH.itemTitle+"'") return mailReadRoute;
    } catch (_) { /* Unsupported manager or different source: keep normal GM. */ }
  }
  function readResponseStarted(event) {
    try {
      return !!(event?.readyState===2 || event?.readyState===3 || event?.status>0 ||
        event?.loaded>0 || event?.responseHeaders);
    } catch (_) { return true; }
  }
  function reserveReadError(response,url) {
    try {
      if (response.status===200 && !response.redirected && typeof response.finalUrl==='string' &&
          new URL(response.finalUrl).href===new URL(url).href) return null;
    } catch (_) { /* Missing or ambiguous destination. */ }
    return Object.assign(new Error('SP_UNVERIFIED_RESPONSE'),{transportUnavailable:true});
  }

  function gmRequest(options) {
    return new Promise((resolve, reject) => {
      const timeout = options.timeout || FETCH_TIMEOUT_MS;
      const sp = diagnostics.spRequest?.(options);
      if (sp?.deferred) return reject(sp.deferred);
      const route = automaticReadRoute(options,sp?.step);
      const began = Date.now();
      const alternate = !!route && !route.active && route.eligibleUntil>began && route.blockedUntil<=began;
      // A suspended tab may dispatch a late load before its timeout timer.
      // Keep genuine HTTP errors and all write acknowledgements intact.
      const bounded = alternate || (sp?.automatic === true && !options.spManual && options.data == null);
      const started = bounded ? globalThis.performance?.now?.() : undefined;
      const expired = () => bounded && (Date.now()-began>=timeout ||
        (Number.isFinite(started) && globalThis.performance?.now?.()-started>=timeout));
      if (route) {
        route.eligibleUntil = 0;
        route.overlapped = route.active>0;
        route.active++;
      }
      const events = {...sp?.events};
      let received = false;
      if (bounded) {
        // A missing event alone does not prove a missing response. Also rule
        // out a visible status, body progress or headers supplied at timeout.
        const state = events.onreadystatechange, progress = events.onprogress;
        events.onreadystatechange = e => {
          if (readResponseStarted(e)) received=true;
          state?.(e);
        };
        events.onprogress = e => { received=true; progress?.(e); };
      }
      const trace = (options.trace || sp) && {step:sp?.step || options.trace?.step,checkId:options.trace?.checkId,timeoutMs:timeout};
      const finishDiagnostic = diagnostics.begin(diagnostics.requestScope(options.url), 3000, 'request', trace);
      let request;
      let settled = false, abortOnReturn = false;
      const finish = (error, response, timeoutSource) => {
        if (settled) return;
        // A stopped redirect can surface as an error or as a 3xx reply.
        // Leave genuine HTTP errors and Retry-After intact.
        if (bounded && error && !timeoutSource && response &&
            (!response.status || (response.status>=300 && response.status<400)) &&
            isSharePointLoginRedirect(response)) error=new Error('SP_LOGIN_REQUIRED');
        settled = true;
        clearTimeout(timer);
        if (route) {
          route.active--;
          const end = Date.now();
          if (alternate && error) route.blockedUntil = end+300000;
          if (timeoutSource && !alternate && !received && !route.overlapped && route.blockedUntil<=end) {
            route.eligibleUntil = end+60000;
          }
        }
        try { sp?.finish(error,response,timeoutSource,received); } catch (_) {}
        finishDiagnostic(error, {timeoutSource,httpStatus:response?.status || error?.status});
        if (error) reject(error); else resolve(response);
      };
      const expire = () => {
        if (settled) return;
        finish(new Error('Timeout'), null, 'timer');
        abortOnReturn = !request;
        try { request?.abort(); } catch (_) {}
      };
      const timer = setTimeout(expire,timeout);
      const details = {
        method: options.method || 'GET',
        url: options.url,
        headers: options.headers || {},
        data: options.data,
        anonymous: false,
        withCredentials: true,
        timeout,
        ...events,
        ...(alternate ? {fetch:true,redirect:'error'} : {}),
        onload: response => {
          if (settled) return;
          if (response?.status>=200 && response.status<300) {
            // A confirmed login challenge revokes access even when the
            // callback arrives after the deadline and before a delayed timer.
            if (bounded && isSharePointLoginRedirect(response)) return finish(new Error('SP_LOGIN_REQUIRED'),response);
            if (expired()) { received=true; return expire(); }
            if (alternate) {
              const error = reserveReadError(response,options.url);
              if (error) return finish(error,response);
            }
            return finish(null,response);
          }
          if (alternate && !response?.status) return finish(Object.assign(new TypeError('Netværksfejl'),{transportUnavailable:true}),response);
          const error = new Error('HTTP ' + response?.status);
          error.status = response?.status;
          finish(error,response);
        },
        onerror: error => finish(options.trace && !error?.status
          ? Object.assign(new TypeError('Netværksfejl'),{transportUnavailable:true})
          : error || new Error('Netværksfejl'),error),
        ontimeout: e => {
          if (readResponseStarted(e)) received=true;
          finish(new Error('Timeout'), null, 'transport');
        },
        onabort: () => finish(new Error('Afbrudt'))
      };
      try {
        sp?.dispatch?.(alternate);
        request = GM_xmlhttpRequest(details);
        sp?.dispatched?.();
        if (abortOnReturn) request?.abort();
        else if (!settled && expired()) expire();
      } catch (error) { finish(error); }
    });
  }

  async function gmGET(url, timeout = FETCH_TIMEOUT_MS) {
    const response = await gmRequest({
      method: 'GET',
      url,
      timeout,
      headers: {
        'Accept': '*/*',
        ...(new URL(url, ORIGIN).origin === ORIGIN ? {Referer:globalThis.location?.href || ORIGIN} : {}),
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache'
      }
    });
    return response.responseText;
  }

  function getUserKey() {
    try {
      return String(GM_getValue('tpUserKey') || '').trim();
    } catch (_) {
      return '';
    }
  }

  let pushoverConfigInFlight = null;
  let pushoverConfigRetryAt = 0;
  let pushoverConfigFailure = '';
  let pushoverConfigTransient = false;

  async function getPushoverAppToken() {
    const cached = GM_getValue(PUSHOVER_CONFIG_KEY, null);
    const validCached = () => cached && Number.isSafeInteger(cached.checkedAt) &&
      cached.checkedAt > 0 && cached.checkedAt <= now() && typeof cached.appToken === 'string' &&
      /^[a-zA-Z0-9]{30}$/.test(cached.appToken);
    if (validCached() && now() - cached.checkedAt < 300000) return cached.appToken;
    if (pushoverConfigRetryAt > now()) {
      if (validCached() && pushoverConfigTransient) return cached.appToken;
      throw new Error(pushoverConfigFailure);
    }
    if (pushoverConfigInFlight) return pushoverConfigInFlight;
    pushoverConfigInFlight = (async () => {
      let received = false;
      try {
        const filter = encodeURIComponent("Title eq '" + odataQuote(PUSHOVER_CONFIG_TITLE) + "'");
        const url = spListBaseUrl() + '/items?$select=Title,Enabled,SetupData&$filter=' + filter + '&$top=2';
        const response = await gmRequest({ spStep:'pushSetup', url,
          headers: { Accept: 'application/json;odata=nometadata' } });
        received = true;
        const rows = readSettingsRows(response,url,PUSHOVER_CONFIG_TITLE);
        let config;
        try { config = JSON.parse(rows[0]?.SetupData || '{}'); } catch (_) {}
        if (rows.length !== 1 || rows[0].Enabled !== true || config?.version !== 1 ||
            typeof config.appToken !== 'string' || !/^[a-zA-Z0-9]{30}$/.test(config.appToken)) {
          if (!rows.length || (rows.length===1 && rows[0].Enabled===false)) GM_setValue(PUSHOVER_CONFIG_KEY, null);
          const error = new Error('PushoverSetup mangler, er deaktiveret eller har ugyldige data. Kontrollér SharePoint.');
          error.invalidConfig = true;
          throw error;
        }
        GM_setValue(PUSHOVER_CONFIG_KEY, { appToken: config.appToken, checkedAt: now() });
        pushoverConfigRetryAt = 0;
        pushoverConfigFailure = '';
        pushoverConfigTransient = false;
        return config.appToken;
      } catch (error) {
        pushoverConfigRetryAt = now() + 60000;
        pushoverConfigTransient = !received && (temporaryReadError(error) || error?.status===0 ||
          error?.message==='Netværksfejl' || (error?.name==='TypeError' && !error?.status));
        pushoverConfigFailure = error.invalidConfig ? error.message
          : isIncomingCallLoginError(error) ? 'Pushover-opsætning kunne ikke hentes. Log ind på SharePoint i samme browser.'
          : pushoverConfigTransient
            ? 'SharePoint er midlertidigt forsinket. Pushover-opsætningen kunne ikke hentes.'
            : 'Pushover-opsætningen kunne ikke læses. Kontrollér SharePoint.';
        if (validCached() && pushoverConfigTransient) return cached.appToken;
        throw new Error(pushoverConfigFailure);
      } finally { pushoverConfigInFlight = null; }
    })();
    return pushoverConfigInFlight;
  }

  async function sendPushover(message, title = 'Temponizer', preparedAppToken) {
    const userKey = getUserKey();
    if (!userKey) return { status: 'waiting', reason: 'Pushover-nøgle mangler' };
    let appToken = preparedAppToken;
    try { appToken ||= await getPushoverAppToken(); }
    catch (error) { return { status: 'waiting', reason: error.message }; }
    if (userKey !== getUserKey() || hasNewerLeader()) {
      return { status: 'waiting', reason: 'Afventer korrekt version og modtager.' };
    }
    return submitPushover(encodePushover(message,title,appToken,userKey));
  }

  function encodePushover(message, title, appToken, userKey) {
    const safeTitle = truncateText(title, 80);
    const safeMessage = truncateText(message, 850);
    return [
      'token=' + encodeURIComponent(appToken),
      'user=' + encodeURIComponent(userKey),
      'title=' + encodeURIComponent(safeTitle),
      'message=' + encodeURIComponent(safeMessage)
    ].join('&');
  }

  function submitPushover(body) {
    return new Promise(resolve => {
      let finished = false;
      const finish = result => {
        if (finished) return;
        finished = true;
        clearTimeout(deadline);
        resolve(result);
      };
      const deadline = setTimeout(() => finish({ status: 'unknown', reason: 'Ingen kvittering. Kontrollér Pushover før ny afsendelse.' }), FETCH_TIMEOUT_MS + 1000);
      try { GM_xmlhttpRequest({
      method: 'POST',
      url: 'https://api.pushover.net/1/messages.json',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: body,
      timeout: FETCH_TIMEOUT_MS,
      onload: response => {
        let payload;
        try { payload = JSON.parse(response.responseText); } catch (_) {}
        if (response.status === 200 && payload?.status === 1) {
          finish({ status: 'sent', request: String(payload.request || '') });
        } else if (payload?.status === 0) {
          if (Array.isArray(payload.errors) && payload.errors.some(error => /application|token/i.test(String(error)))) {
            GM_setValue(PUSHOVER_CONFIG_KEY, null);
            pushoverConfigRetryAt = 0;
          }
          finish({ status: response.status >= 500 ? 'retry' : 'blocked', reason: 'Pushover afviste afsendelsen (HTTP ' + response.status + ')' });
        } else {
          finish({ status: 'unknown', reason: 'Uventet svar. Kontrollér Pushover før ny afsendelse.' });
        }
      },
      onerror: () => finish({ status: 'unknown', reason: 'Netværksfejl. Levering kunne ikke bekræftes.' }),
      ontimeout: () => finish({ status: 'unknown', reason: 'Timeout. Levering kunne ikke bekræftes.' })
      }); } catch (_) {
        finish({ status: 'blocked', reason: 'Tampermonkey kunne ikke starte afsendelsen' });
      }
    });
  }

  const OUTBOX_PREFIX = 'tpPushOutboxV1_';
  let outboxInFlight = false, outboxAdded = false;

  // Only immutable terminal receipts can be skipped. Never cache payloads,
  // unresolved deliveries, or a parent whose split still needs recovery.
  const outboxReceipts = new Map();
  let receiptScanAt = 0;
  globalThis.addEventListener?.('storage', event => {
    if (event.key == null) outboxReceipts.clear();
    else if (event.key.startsWith(OUTBOX_PREFIX)) {
      outboxReceipts.delete(event.key);
      if (outboxInFlight && !outboxAdded && event.oldValue === null && event.newValue) {
        try {
          const job = JSON.parse(event.newValue);
          if (job?.status === 'queued' && event.key === OUTBOX_PREFIX + job.id) outboxAdded = true;
        } catch (_) { /* A damaged receipt is not a new job. */ }
      }
    }
  });

  function getNotificationOutbox(skipReceipts = false, onUnreadable) {
    const time = now();
    if (time < receiptScanAt || time - receiptScanAt >= 60000) {
      // Also revalidate after missing a storage event or resuming a tab.
      outboxReceipts.clear();
      receiptScanAt = time;
    }
    const jobs = [];
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(OUTBOX_PREFIX)) continue;
      if (skipReceipts && outboxReceipts.get(key) >= time) continue;
      const job = loadJson(key, null);
      if (!job?.id || !Number.isFinite(job.createdAt) || key !== OUTBOX_PREFIX + job.id) {
        // Never follow a damaged receipt's id into a different job.
        onUnreadable?.();
        continue;
      }
      const expires = job.createdAt + MESSAGE_SEEN_TTL_MS;
      if (!job.splitJobs && (job.status === 'sent' || job.status === 'cancelled') && expires >= time) {
        if (outboxReceipts.size < 2000) outboxReceipts.set(key, expires);
        if (skipReceipts) continue;
      } else outboxReceipts.delete(key);
      jobs.push(job);
    }
    return jobs.sort((left, right) => left.createdAt - right.createdAt);
  }

  function saveOutboxJob(job) {
    const key = OUTBOX_PREFIX + job.id;
    const previous = loadJson(key,null);
    const trace = eventJournal.validTrace(previous?.diagnosticTrace) ? previous.diagnosticTrace : eventJournal.newTrace();
    job = { ...job, diagnosticTrace:trace };
    const value = JSON.stringify(job);
    // Never skip an actual transition, a changed retry deadline, or the removal of payload data.
    if ((job.status === 'expired' || job.status === 'waiting') && localStorage.getItem(key) === value) return;
    outboxReceipts.delete(key);
    localStorage.setItem(key, value);
    if (localStorage.getItem(key) !== value) throw new Error('Afsendelseskøen kunne ikke gemmes');
    eventJournal.delivery(job,previous);
    diagnostics.record('push','queue',{outcome:job.status,attempt:job.attempts},['unknown','blocked','retry'].includes(job.status));
    return value;
  }

  function pushRecipientId(key = getUserKey()) {
    return key ? notificationDeliveryId('recipient', { title: key }) : '';
  }

  function enqueueNotification(kind, enableKey, notification, eventIds, events = [], recipient = pushRecipientId(), mailEpoch) {
    const id = notificationDeliveryId(kind, notification, eventIds);
    // A read error or a damaged receipt cannot prove that a send is new.
    if (localStorage.getItem(OUTBOX_PREFIX + id) === null) {
      const status = recipient && recipient !== pushRecipientId() ? 'blocked' : 'queued';
      saveOutboxJob({ id, kind, enableKey, notification, events, recipient, mailEpoch,
        createdAt: now(), status, attempts: 0, nextAttemptAt: 0,
        reason: status === 'blocked' ? 'Pushover-modtageren er ændret. Ikke sendt.' : undefined });
      if (outboxInFlight && status === 'queued') outboxAdded = true;
      diagnostics.record('push','queue',{outcome:status,count:events?.length || 0});
    }
    void drainNotificationOutbox();
  }

  function freshOutboxSource(health) {
    const at = health.checkedAt || health.lastSuccess;
    const age = now() - at;
    return (!health.error || health.partial) && Number.isSafeInteger(at) && at>0 && age>=0 && age<=60000;
  }

  function mailJobCurrent(job) {
    const epoch = loadJson(MAIL_STATUS_KEY, {}).writtenAt || 0;
    const age = now() - job.createdAt;
    // Older queued mail predates explicit consent stamps and only has its creation time.
    return (!Object.hasOwn(job,'mailEpoch') || job.mailEpoch === epoch) &&
      job.createdAt > epoch && age >= 0 && age <= MAIL_MAX_AGE_MS;
  }

  function outboxChoice(job) {
    if (job.kind !== 'mail') return localStorage.getItem(job.enableKey) === 'true';
    return readMailChoice() && job.enableKey === TP_MAIL_PUSH.key && mailJobCurrent(job);
  }

  function confirmOutboxChoice(job, marked = false) {
    const choice = outboxChoice(job);
    if (choice === true) return true;
    if (choice === false) {
      saveOutboxJob({ ...job, status: 'cancelled', notification: undefined, events: undefined });
    } else if (marked) {
      // The marker was saved but nothing was sent. Restore the paused job.
      saveOutboxJob(job);
    }
    return false;
  }

  function refreshQueuedNotification(job) {
    if (job.kind === 'mail' && !mailJobCurrent(job)) {
      return { ...job, status: 'cancelled', notification: undefined, events: undefined,
        reason: 'Mailen er ikke længere aktuel' };
    }
    if (!job.events?.length) return job;
    const health = loadJson('tpPollHealthV1_' + job.kind, {});
    if (!freshOutboxSource(health)) {
      return { ...job, status: 'waiting', reason: 'Afventer frisk kontrol i Temponizer' };
    }
    const state = loadJson(job.kind === 'msg' ? ST_MSG_KEY : ST_INT_KEY, {});
    if (!state.initialized) return { ...job, status: 'waiting', reason: 'Afventer initialisering' };
    const relevant = job.kind === 'msg' ? job.events.filter(event => event.kind !== 'generic'
      || genericMessageStillUnread(event,state.total,state.rawTotal,state.userFallback,health.partial)) : job.events;
    if (!relevant.length) return { ...job, status:'cancelled', reason:'Hændelsen er ikke længere aktuel', notification:undefined, events:undefined };
    const uncertain = relevant.some(event => job.kind === 'int'
      ? interestBelongsToFailedShift(state.pairs?.[event.key] || event.entry, state.failedShifts || [])
      : (event.kind === 'generic' ? !!health.error && event.targetUsers == null
        : state.records?.[event.key]?.unread > 0 && state.records[event.key].incoming == null));
    if (uncertain) return { ...job, status: 'waiting', reason: 'Afventer kontrol af denne hændelse' };
    const events = job.kind === 'msg'
      ? prunePendingMessageEvents(relevant, state.records, state.total, state.rawTotal, state.userFallback)
      : prunePendingInterestEvents(relevant, state.pairs);
    if (!events.length) return { ...job, status: 'cancelled', reason: 'Hændelsen er ikke længere aktuel', notification: undefined, events: undefined };
    return { ...job, events, notification: job.kind === 'msg' ? formatMessageNotification(events)
      : formatInterestNotification(events.map(event => ({ ...event, entry: state.pairs[event.key] }))), reason: '' };
  }

  function restoreInterestSplit(job) {
    if (job.kind !== 'int' || job.status !== 'cancelled' || !Array.isArray(job.splitJobs)) return [];
    const children = job.splitJobs;
    if (children.length !== 2 || children.some((child,index) => child.id !== job.id + (index ? ':held' : ':ready'))) {
      throw new Error('Ugyldig opdeling i interessekoeen');
    }
    for (const child of children) {
      // Existing child receipts always win, including after an interrupted recovery.
      if (localStorage.getItem(OUTBOX_PREFIX + child.id) === null) saveOutboxJob(child);
    }
    saveOutboxJob({ ...job, splitJobs: undefined });
    return children;
  }

  function splitUncertainInterestJob(job) {
    if (job.kind !== 'int' || job.events?.length < 2 || !Array.isArray(job.events)) return [];
    if (!freshOutboxSource(loadJson('tpPollHealthV1_int', {}))) return [];
    const state = loadJson(ST_INT_KEY, {});
    if (!state.initialized) return [];
    const uncertain = event => interestBelongsToFailedShift(state.pairs?.[event.key] || event.entry, state.failedShifts || []);
    const held = job.events.filter(uncertain);
    const ready = prunePendingInterestEvents(job.events.filter(event => !uncertain(event)), state.pairs);
    if (!held.length || !ready.length) return [];
    const child = (events,suffix) => ({ ...job, id:job.id + suffix, diagnosticTrace:undefined, events,
      status:'queued', reason:'', notification:formatInterestNotification(events.map(event => ({...event,entry:state.pairs?.[event.key] || event.entry}))) });
    // Persist the complete plan before either child can send. A later leader can finish it.
    const parent = { ...job, status:'cancelled', reason:'Opdelt i sikre og afventende interesser',
      notification:undefined, events:undefined, splitJobs:[child(ready,':ready'),child(held,':held')] };
    saveOutboxJob(parent);
    return restoreInterestSplit(parent);
  }

  async function drainNotificationOutbox() {
    const generation = getLeadershipGeneration();
    if (!runtimeGuard.canNotify() || !generation || outboxInFlight) return;
    outboxInFlight = true;
    try {
      // Include children restored during a split. Even if a retry becomes due
      // while another POST is pending, the next ordinary poll owns that retry.
      const visited = new Set();
      const runPass = async ownsLock => {
        const current = () => runtimeGuard.canNotify() && isCurrentLeadership(generation) && ownsLock();
        if (!current()) return false;
        outboxAdded = false;
        const jobs = getNotificationOutbox(true);
        for (const saved of jobs) {
          if (!current()) break;
          if (visited.has(saved.id)) continue;
          visited.add(saved.id);
          const key = OUTBOX_PREFIX + saved.id;
          const original = localStorage.getItem(key);
          let job;
          try { job = JSON.parse(original); }
          catch { continue; } // The status view reports the damaged slot.
          if (!job || job.id !== saved.id || !Number.isFinite(job.createdAt)) continue;
          if (job.splitJobs) jobs.push(...restoreInterestSplit(job));
          if (['sent', 'cancelled'].includes(job.status)) {
            if (now() - job.createdAt > MESSAGE_SEEN_TTL_MS) localStorage.removeItem(OUTBOX_PREFIX + job.id);
            continue;
          }
          if (now() - job.createdAt > 86400000) {
            saveOutboxJob({ ...job, notification: undefined, events: undefined, status: 'expired', reason: 'Mere end 24 timer gammel. Ikke sendt igen automatisk.' });
            if (now() - job.createdAt > MESSAGE_SEEN_TTL_MS) localStorage.removeItem(OUTBOX_PREFIX + job.id);
            continue;
          }
          if (job.status === 'sending') {
            saveOutboxJob({ ...job, status: 'unknown', reason: 'Browseren blev afbrudt under afsendelse. Kontrollér Pushover.' });
            continue;
          }
          if (!['queued', 'retry', 'waiting'].includes(job.status) || job.nextAttemptAt > now()) continue;
          if (job.kind === 'mail' && mailPreferenceBlocked()) continue;
          const split = splitUncertainInterestJob(job);
          if (split.length) { jobs.push(...split); continue; }
          const refreshed = refreshQueuedNotification(job);
          if (refreshed.status === 'cancelled' || (refreshed.status === 'waiting' && refreshed.reason.startsWith('Afventer'))) {
            saveOutboxJob(refreshed);
            continue;
          }
          job = refreshed;
          if (!confirmOutboxChoice(job)) continue;
          const recipient = pushRecipientId();
          if (!recipient) {
            saveOutboxJob({ ...job, status: 'waiting', reason: 'Pushover-nøgle mangler' });
            continue;
          }
          if ((job.kind === 'mail' || job.recipient) && job.recipient !== recipient) {
            saveOutboxJob({ ...job, status: 'blocked', reason: 'Pushover-modtageren er ændret. Ikke sendt.' });
            continue;
          }
          let appToken;
          try { appToken = await getPushoverAppToken(); }
          catch (error) {
            if (!current() || localStorage.getItem(key)!==original) continue;
            saveOutboxJob({ ...job, status: 'waiting', reason: error.message, nextAttemptAt: now() + 60000 });
            continue;
          }
          if (!current() || localStorage.getItem(key)!==original) continue;
          const userKey = getUserKey();
          if (recipient !== pushRecipientId(userKey)) {
            saveOutboxJob({ ...job, status: 'blocked', reason: 'Pushover-modtageren blev ændret under kontrollen. Ikke sendt.' });
            continue;
          }
          const lateSplit = splitUncertainInterestJob(job);
          if (lateSplit.length) { jobs.push(...lateSplit); continue; }
          job = refreshQueuedNotification(job);
          if (job.status === 'cancelled' || (job.status === 'waiting' && job.reason.startsWith('Afventer'))) {
            saveOutboxJob(job);
            continue;
          }
          if (!confirmOutboxChoice(job)) continue;
          // A malformed legacy payload is a local error, not an ambiguous send.
          let body;
          try { body = encodePushover(job.notification.body,job.notification.title,appToken,userKey); }
          catch {
            saveOutboxJob({ ...job, status:'blocked', reason:'Teksten kunne ikke klargøres. Ikke sendt.' });
            continue;
          }
          if (!current() || localStorage.getItem(key)!==original) continue;
          const sending = { ...job, recipient, status: 'sending', attempts: job.attempts + 1,
            attemptId:crypto.randomUUID() };
          const marker = saveOutboxJob(sending);
          if (!current() || localStorage.getItem(key)!==marker) continue;
          if (!confirmOutboxChoice(job,true)) continue;
          if (getUserKey()!==userKey) {
            saveOutboxJob({ ...job, status:'blocked', reason:'Pushover-modtageren er ændret. Ikke sendt.' });
            continue;
          }
          const result = await submitPushover(body);
          // A paused tab may return to a replaced lease or a newer receipt.
          // Only the unchanged, unique attempt is eligible for this result.
          if (!current() || localStorage.getItem(key)!==marker) continue;
          const status = result.status === 'retry' && sending.attempts >= 5 ? 'blocked' : result.status;
          saveOutboxJob({ ...sending, ...result, status,
            nextAttemptAt: status === 'retry' ? now() + Math.min(300000, 5000 * 2 ** (sending.attempts - 1)) : 0,
            notification: status === 'sent' ? undefined : job.notification,
            events: status === 'sent' ? undefined : job.events });
        }
        return current();
      };
      const completed = await withCrossTabProcessLock('push-outbox',runPass);
      // Yield the lock, then handle arrivals since the first snapshot once.
      // Further arrivals wait for an ordinary poll, even under continuous load.
      if (completed && outboxAdded && runtimeGuard.canNotify() && isCurrentLeadership(generation)) {
        await withCrossTabProcessLock('push-outbox',runPass);
      }
      if (completed) observeOutboxPass(false);
    } catch (error) {
      observeOutboxPass(true);
      diagnostics.record('push','error',{outcome:'failed'},true);
      console.warn('[TP][PUSHOVER] Køen kunne ikke behandles', diagnostics.errorKind(error));
    } finally {
      outboxInFlight = false;
      outboxAdded = false;
      paintPollingHealth();
    }
  }

  function canRetryDelivery(job) {
    return ['blocked', 'unknown'].includes(job.status) && job.notification &&
      (job.kind !== 'mail' || (job.recipient && job.recipient === pushRecipientId() && outboxChoice(job)));
  }

  function showNotificationDeliveryStatus() {
    const previous = document.getElementById('tpDeliveryStatus');
    previous?.close(); previous?.remove();
    const dialog = document.createElement('dialog');
    dialog.id = 'tpDeliveryStatus';
    dialog.style.cssText = 'box-sizing:border-box;width:420px;max-width:calc(100vw - 24px);max-height:70vh;overflow:auto;padding:14px;border:1px solid #bcc4ca;border-radius:4px;background:#fff;color:#20272b;font:12px Arial,sans-serif';
    const heading = document.createElement('strong');
    heading.textContent = 'Pushover-afsendelser';
    dialog.appendChild(heading);
    settingsHeader(dialog,'pulse');
    // A snapshot of source freshness at open time, independent of the delivery queue.
    let waitingForSource = false;
    const sourceWarnings = [['msg','Beskeder'],['int','Interesser']].map(([kind,label]) => {
      const health = loadJson('tpPollHealthV1_' + kind, {}) || {};
      const checkedAt = health.checkedAt || health.lastSuccess;
      const valid = Number.isFinite(checkedAt) && checkedAt > 0 && checkedAt <= now();
      const stale = !valid || now() - checkedAt > 60000;
      // partial permits verified events through even after a partial read. It is also set on success.
      const partial = !!health.error && !!health.partial;
      const state = partial ? 'Delvist svar' : health.error ? 'Fejl' : stale ? 'Afventer frisk kontrol' : 'Opdateret';
      const row = document.createElement('div'), item = document.createElement('div');
      row.className = 'tpSourceState';
      const title = document.createElement('strong'), time = document.createElement('small'), flag = document.createElement('span');
      title.textContent = label;
      time.textContent = valid ? 'Seneste kontrol kl. ' + new Date(checkedAt).toLocaleTimeString('da-DK') : 'Intet bekræftet kontroltidspunkt';
      flag.textContent = state;
      flag.dataset.current = String(!stale && !health.error);
      waitingForSource ||= stale || partial;
      item.append(title,time);
      if (health.error || stale) {
        const last = document.createElement('small');
        const success = health.lastSuccess;
        last.textContent = Number.isFinite(success) && success > 0 && success <= now()
          ? 'Seneste fulde svar ' + new Date(success).toLocaleString('da-DK')
          : 'Seneste fulde svar er ukendt';
        item.append(last);
      }
      row.append(item,flag);
      dialog.append(row);
      return health.error ? label + ': ' + health.error : '';
    }).filter(Boolean);
    if (waitingForSource) {
      const note = document.createElement('p');
      note.dataset.sourceNote = 'true';
      note.textContent = 'Afsendelse kræver en kontrol inden for 60 sekunder.';
      dialog.append(note);
    }
    sourceWarnings.push(...runtimeGuard.failures().map(item => item.label + ': fejl. Genindlæs siden.'));
    for (const text of sourceWarnings) {
      const row = document.createElement('p'); row.dataset.sourceNote = 'true'; row.textContent = text; dialog.appendChild(row);
    }
    const pending = readPendingDeliveries();
    const {jobs, available:queueAvailable} = pending;
    if (!queueAvailable) {
      const row = document.createElement('p'); row.textContent = 'Browserlageret kunne ikke læses. Genindlæs siden.'; dialog.appendChild(row);
    }
    if (!jobs.length) {
      const text = document.createElement('p');
      text.textContent = !queueAvailable ? 'Afsendelsernes status er ukendt.'
        : sourceWarnings.length || waitingForSource ? 'Ingen kendte afsendelser i kø. Se Tekniske detaljer under Kanaler.' : 'Ingen afsendelser afventer.';
      dialog.appendChild(text);
    }
    for (const job of jobs.slice(-20).reverse()) {
      const row = document.createElement('div');
      row.style.cssText = 'padding:10px 0;border-bottom:1px solid #e1e4e7;overflow-wrap:anywhere';
      const text = document.createElement('p');
      text.style.margin = '0 0 6px';
      text.textContent = (job.notification?.title || 'Udløbet afsendelse') + ': ' + (job.reason || 'Afventer kvittering');
      row.appendChild(text);
      driftHistory(row,job);
      if (job.reason?.includes('Log ind på SharePoint')) {
        const login = document.createElement('a');
        login.textContent = 'Log ind på SharePoint';
        login.href = TP_MAIL_PUSH.loginUrl;
        login.target = '_blank';
        login.rel = 'noopener noreferrer';
        login.style.cssText = 'display:block;margin:6px 0;color:#1769aa';
        row.appendChild(login);
      }
      if (canRetryDelivery(job)) {
        const note = document.createElement('p');
        note.className = 'tpRetryNote';
        note.innerHTML = '<strong>Kontrollér Pushover først</strong>Et nyt forsøg kan give en dublet, hvis du allerede har modtaget notifikationen.';
        row.appendChild(note);
        const retry = document.createElement('button');
        retry.textContent = 'Forsøg igen';
        retry.title = 'Forsøg afsendelse igen';
        retry.setAttribute('aria-label', retry.title);
        retry.addEventListener('click', async () => {
          if (!confirm('Send denne notifikation igen? Hvis den allerede er modtaget, kommer den to gange.')) return;
          await withCrossTabProcessLock('push-outbox', () => {
            const current = loadJson(OUTBOX_PREFIX + job.id, null);
            if (current?.id === job.id && current.kind === job.kind && current.attemptId === job.attemptId &&
                current.recipient === job.recipient && current.status === job.status && canRetryDelivery(current)) {
              const recipient = current.kind === 'mail' ? current.recipient : pushRecipientId();
              saveOutboxJob({ ...current, recipient, status: 'queued', attempts: 0, reason: '', nextAttemptAt: 0 });
            }
          });
          dialog.close();
          void drainNotificationOutbox();
        });
        row.appendChild(retry);
      }
      if (job.status !== 'sending') {
        const dismiss = document.createElement('button');
        dismiss.textContent = 'Fjern fra køen';
        dismiss.title = 'Fjern fra afsendelseskøen';
        dismiss.setAttribute('aria-label', dismiss.title);
        dismiss.style.marginLeft = '6px';
        dismiss.addEventListener('click', async () => {
          await withCrossTabProcessLock('push-outbox', () => {
            const current = loadJson(OUTBOX_PREFIX + job.id, null);
            if (current && current.status !== 'sent') saveOutboxJob({ ...current, status: 'cancelled', notification: undefined, events: undefined });
          });
          showNotificationDeliveryStatus();
          paintPollingHealth();
        });
        row.appendChild(dismiss);
      }
      dialog.appendChild(row);
    }
    const checkAccount = driftLayout(dialog,pending,waitingForSource || sourceWarnings.length > 0);
    dialog.addEventListener('close', () => dialog.remove());
    document.body.appendChild(dialog);
    dialog.showModal();
    void checkAccount();
  }
  function showOsNotification(message, duration = 4500) {
    const safeMessage = truncateText(message, 260);
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        const notification = new Notification('Temponizer', { body: safeMessage });
        setTimeout(() => notification.close(), Math.min(duration, 6000));
      }
    } catch (_) {}
  }

  function positionDomToast(element = document.getElementById('tpToast')) {
    if (!element) return;
    const callCard = document.getElementById('tpIncomingCallCard');
    const panel = document.getElementById('tpPanel');
    const occupied = callCard || panel;
    const rect = occupied?.getBoundingClientRect();
    element.style.bottom = (rect ? Math.max(16, window.innerHeight - rect.top + 10) : 16) + 'px';
  }

  function showDomToast(message, duration = 4500) {
    const safeMessage = truncateText(message, 260);
    try {
      let element = document.getElementById('tpToast');
      if (!element) {
        element = document.createElement('div');
        element.id = 'tpToast';
        element.style.cssText = [
          'position:fixed', 'right:16px', 'bottom:16px', 'z-index:2147483646',
          'background:#111', 'color:#fff', 'padding:10px 12px', 'border-radius:8px',
          'box-shadow:0 10px 30px rgba(0,0,0,.35)', 'font-size:13px',
          'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
          'max-width:360px', 'white-space:pre-line', 'opacity:0', 'transition:opacity .25s'
        ].join(';');
        document.body.appendChild(element);
        requestAnimationFrame(() => { element.style.opacity = '1'; });
      } else {
        element.style.opacity = '1';
      }
      element.textContent = safeMessage;
      positionDomToast(element);
      clearTimeout(element._tpTimer);
      clearTimeout(element._tpRemoveTimer);
      element._tpTimer = setTimeout(() => {
        element.style.opacity = '0';
        element._tpRemoveTimer = setTimeout(() => element.remove(), 250);
      }, duration);
    } catch (_) {}
  }

  function showToast(message, duration = 4500) {
    showOsNotification(message, duration);
    showDomToast(message, duration);
  }

  function removeIncomingCallCard() {
    const card = document.getElementById('tpIncomingCallCard');
    if (!card) return;
    clearTimeout(card._tpTimer);
    card.remove();
    positionDomToast();
  }

  function showOtherCallCount(card, count) {
    // At most four pages, excluding the newest call shown on the card.
    if (!Number.isSafeInteger(count) || count < 1 || count >= 4 * TP_CALL_QUEUE.batchSize) return 0;
    const note = document.createElement('small');
    note.id = 'tpIncomingCallOtherCount';
    note.style.cssText = 'display:block;padding:0 9px 8px;font-size:12px;color:#48555c';
    note.textContent = count + (count === 1 ? ' øvrigt opkald' : ' øvrige opkald');
    card.appendChild(note);
    card.setAttribute('aria-describedby',note.id);
    positionDomToast();
    return count;
  }

  function showIncomingCallCard({ phone, matches = [], state = 'ready' }) {
    removeIncomingCallCard();
    const card = document.createElement('aside');
    card.id = 'tpIncomingCallCard';
    card.style.cssText = [
      'position:fixed', 'right:16px', 'bottom:16px', 'z-index:2147483647',
      'width:min(320px,calc(100vw - 32px))', 'overflow:hidden',
      'border:1px solid #aeb2b4', 'border-radius:3px', 'background:#fff', 'color:#333',
      'box-shadow:0 8px 24px rgba(30,35,38,.28)',
      'font:12px/1.3 sans-serif,Verdana,Arial,Helvetica,sans-serif', 'letter-spacing:0'
    ].join(';');
    const panelRect = document.getElementById('tpPanel')?.getBoundingClientRect();
    if (panelRect) card.style.bottom = Math.max(16, window.innerHeight - panelRect.top + 10) + 'px';

    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;gap:7px;padding:7px 8px;border-bottom:1px solid #c9ccce;background:#e9eaea';
    const icon = document.createElement('span');
    icon.textContent = '☎';
    icon.setAttribute('aria-hidden', 'true');
    icon.style.cssText = 'font-size:15px;color:#3f6f85';
    const title = document.createElement('strong');
    title.textContent = 'Indgående opkald';
    title.style.cssText = 'font-size:12px;font-weight:600';
    const close = document.createElement('button');
    close.type = 'button';
    close.title = 'Luk';
    close.setAttribute('aria-label', 'Luk');
    close.textContent = '×';
    close.style.cssText = 'margin-left:auto;width:22px;height:22px;padding:0;border:0;background:transparent;color:#666;font:18px/20px Arial;cursor:pointer';
    close.addEventListener('click', () => {
      dismissPhoneCard(card);
      removeIncomingCallCard();
    });
    head.append(icon, title, close);

    const content = document.createElement('div');
    content.style.cssText = 'padding:9px';
    const formattedPhone = formatPhoneNumber(phone);
    if (state === 'loading') {
      content.textContent = 'Finder vikar for ' + formattedPhone + '…';
      content.style.color = '#666';
    } else if (state === 'login') {
      const message = document.createElement('strong');
      message.textContent = 'Log ind i Temponizer';
      message.style.cssText = 'display:block;font-size:13px;font-weight:600';
      const detail = document.createElement('span');
      detail.textContent = 'Nummeret kan først slås op efter login.';
      detail.style.cssText = 'display:block;margin-top:3px;color:#6a6a6a';
      content.append(message, detail);
    } else if (state === 'error') {
      const message = document.createElement('strong');
      message.textContent = 'Nummeropslag mislykkedes';
      message.style.cssText = 'display:block;font-size:13px;font-weight:600';
      const number = document.createElement('span');
      number.textContent = formattedPhone;
      number.style.cssText = 'display:block;margin-top:2px;color:#6a6a6a';
      content.append(message, number);
    } else if (!matches.length) {
      const name = document.createElement('strong');
      name.textContent = 'Nummeret blev ikke fundet';
      name.style.cssText = 'display:block;font-size:13px;font-weight:600';
      const number = document.createElement('span');
      number.textContent = formattedPhone;
      number.style.cssText = 'display:block;margin-top:2px;color:#6a6a6a';
      content.append(name, number);
    } else {
      const intro = document.createElement('div');
      intro.textContent = matches.length === 1 ? formattedPhone : matches.length + ' vikarer matcher ' + formattedPhone;
      intro.style.cssText = 'margin-bottom:6px;color:#6a6a6a;font-size:11px';
      content.appendChild(intro);
      for (const match of matches) {
        const link = document.createElement('a');
        link.href = match.profileUrl;
        link.style.cssText = 'display:flex;align-items:center;gap:8px;min-height:32px;padding:5px 7px;border:1px solid #c6c9ca;background:#f8f8f8;color:#333;text-decoration:none';
        if (content.querySelector('a')) link.style.marginTop = '5px';
        const name = document.createElement('strong');
        name.textContent = match.name;
        name.style.cssText = 'min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600';
        const action = document.createElement('span');
        action.textContent = matches.length === 1 ? '› Åbn profil' : 'Åbn profil ›';
        action.style.cssText = 'margin-left:auto;color:#276f91;white-space:nowrap;font-size:11px';
        link.append(name, action);
        content.appendChild(link);
      }
    }

    card.append(head, content);
    document.body.appendChild(card);
    positionDomToast();
    if (state !== 'loading') {
      const duration = matches.length ? INCOMING_CALL_CARD_MS : 8000;
      card._tpTimer = setTimeout(removeIncomingCallCard, duration);
    }
    return card;
  }

  function showIncomingCallOsNotification(match, phone) {
    try {
      if (!match || !('Notification' in window) || Notification.permission !== 'granted') return;
      const notification = new Notification('Indgående opkald', {
        body: match.name + ' · ' + formatPhoneNumber(phone)
      });
      notification.onclick = () => {
        try { globalThis.focus(); } catch (_) {}
        if (match.profileUrl) globalThis.location.href = match.profileUrl;
        notification.close();
      };
      setTimeout(() => notification.close(), Math.min(INCOMING_CALL_CARD_MS, 30000));
    } catch (_) {}
  }

  function shouldShowIncomingCallOsNotification(
    isHidden = document.hidden,
    hasFocus = typeof document.hasFocus !== 'function' || document.hasFocus()
  ) {
    return isHidden || !hasFocus;
  }

  let incomingCallAccountGeneration = 0;
  let incomingCallIdentityRequest = 0;
  let incomingCallIdentityApplied = 0;

  function getIncomingCallAccount() {
    return { email: incomingCallUserEmail, generation: incomingCallAccountGeneration };
  }

  function isIncomingCallAccountCurrent(account) {
    return !!account?.email && account.email === incomingCallUserEmail
      && account.generation === incomingCallAccountGeneration;
  }

  async function releaseIncomingCallClaim(eventId) {
    await withCrossTabProcessLock('incoming-call', () => {
      const claim = loadJson(INCOMING_CALL_LOCK_KEY, null);
      if (claim?.eventId === eventId && claim.owner === TAB_ID) localStorage.removeItem(INCOMING_CALL_LOCK_KEY);
    });
  }

  async function claimIncomingCall(phone, eventId = phone, account = null) {
    return withCrossTabProcessLock('incoming-call', () => {
      if (account && !isIncomingCallAccountCurrent(account)) return false;
      const last = loadJson(INCOMING_CALL_LOCK_KEY, null);
      const time = now();
      const lastEventId = last?.eventId || last?.phone;
      if (lastEventId === eventId && time - clampInteger(last.ts, 0) < INCOMING_CALL_LOCK_MS) return false;
      saveJson(INCOMING_CALL_LOCK_KEY, { eventId, phone, ts: time, owner: TAB_ID });
      return true;
    });
  }

  async function handleIncomingCall(phone, eventId = phone, options = {}) {
    const account = options.account || (incomingCallUserEmail ? getIncomingCallAccount() : null);
    const isCurrent = () => (!account || isIncomingCallAccountCurrent(account))
      && (!options.current || options.current());
    if (!isCurrent()) return { status: 'stale' };
    const outgoing = options.queueTagged !== true && await consumeRecentOutgoingCall(phone);
    if (!isCurrent()) return { status: 'stale' };
    if (outgoing === undefined) return { status: 'busy' };
    if (outgoing) {
      diagnostics.record('phone','call',{outcome:'ignored'},true);
      return { status: 'ignored' };
    }
    const claimed = await claimIncomingCall(phone, eventId, account);
    if (!isCurrent()) {
      if (claimed) await releaseIncomingCallClaim(eventId);
      return { status: 'stale' };
    }
    if (claimed === undefined) return { status: 'busy' };
    if (!claimed) {
      diagnostics.record('phone','call',{outcome:'duplicate'},true);
      return { status: 'duplicate' };
    }
    const checkId = options.checkId || diagnostics.nextCheck();
    const finishDiagnostic = diagnostics.begin('phone', 3000, 'operation',{checkId});
    let lookupError = null;
    const loadingCard = options.retry ? null : showIncomingCallCard({ phone, state: 'loading' });
    try {
      const request = fetchIncomingCallMatches(phone,checkId);
      const matches = await (options.interrupted ? Promise.race([request,options.interrupted]) : request);
      if (matches === null) return {status:'stale'};
      if (!isCurrent()) return { status: 'stale' };
      const card = showIncomingCallCard({ phone, matches });
      diagnostics.record('phone','call',{outcome:'handled',count:matches.length},true);
      if (shouldShowIncomingCallOsNotification()) {
        const match = matches.length === 1 ? matches[0] : {
          name: matches.length ? matches.length + ' mulige vikarer' : 'Nummeret blev ikke fundet'
        };
        if (options.current && anotherPhoneWindowFocused()) {
          // A background app may have crashed without a blur event.
          setTimeout(()=>{
            if (isCurrent() && card.isConnected && shouldShowIncomingCallOsNotification() &&
                loadJson(PHONE_CARD_KEY,null)?.owner === TAB_ID) showIncomingCallOsNotification(match,phone);
          },2000);
        } else showIncomingCallOsNotification(match,phone);
      }
      return { status: 'handled', matches: matches.length, card };
    } catch (error) {
      if (!isCurrent()) return { status: 'stale' };
      lookupError = error;
      console.warn('[TP][CALL] Nummeropslag fejlede', diagnostics.errorKind(error));
      if (!options.retry) showIncomingCallCard({ phone, state: error?.message === 'TP_LOGIN_REQUIRED' ? 'login' : 'error' });
      await releaseIncomingCallClaim(eventId);
      return { status: 'failed', reason: error?.message };
    } finally {
      if (!isCurrent()) {
        if (loadingCard?.isConnected) removeIncomingCallCard();
        await releaseIncomingCallClaim(eventId);
      }
      finishDiagnostic(lookupError);
    }
  }

  function initIncomingCallReceiver() {
    const phone = getIncomingCallNumberFromHash();
    if (!phone) return false;
    try {
      history.replaceState(null, '', globalThis.location.pathname + globalThis.location.search);
    } catch (_) {}
    handleIncomingCall(phone);
    return true;
  }

  function incomingCallQueueListBaseUrl() {
    return TP_CALL_QUEUE.spSite.replace(/\/$/, '')
      + "/_api/web/lists/getbytitle('" + odataQuote(TP_CALL_QUEUE.listTitle) + "')";
  }

  function ensureIncomingCallQueueState(email = incomingCallUserEmail) {
    const saved = loadJson(INCOMING_CALL_QUEUE_STATE_KEY, null);
    // Older cursors can lack an owner. Only a prior verification can tie
    // those to this account. Otherwise start quietly at its own queue.
    const legacy = saved && !saved.email ? getIPnordicVerification() : null;
    const previousEmail = saved?.email || (Number.isSafeInteger(legacy?.verifiedAt) &&
      legacy.verifiedAt > 0 && legacy.verifiedAt <= now() ? legacy.email : '');
    if (saved && typeof saved === 'object' && (!email || email === previousEmail)) {
      return {
        lastId: clampInteger(saved.lastId, 0),
        initializedAt: clampInteger(saved.initializedAt, now()),
        ready: saved.ready === true,
        email: email || previousEmail,
        timeChecks: email && saved.email === email && Array.isArray(saved.timeChecks)
          ? saved.timeChecks.slice(0,4*TP_CALL_QUEUE.batchSize).filter(c=>Number.isSafeInteger(c?.id) && c.id>0 &&
              Number.isInteger(c.attempts) && c.attempts>0 && c.attempts<=3 && typeof c.baseline==='boolean')
          : []
      };
    }
    const state = { lastId: 0, initializedAt: now(), ready: false, email: email || '' };
    saveJson(INCOMING_CALL_QUEUE_STATE_KEY, state);
    return state;
  }

  function isIncomingCallLoginError(error) {
    return error?.status === 401 || error?.status === 403 || error?.message === 'SP_LOGIN_REQUIRED';
  }

  function requireCompleteSharePointRead(response, expectedUrl) {
    if (response && isSharePointLoginRedirect(response)) throw new Error('SP_LOGIN_REQUIRED');
    const invalid = () => { throw new Error('SP_UNVERIFIED_RESPONSE'); };
    if (response?.status !== 200 || response.redirected || typeof response.finalUrl !== 'string' ||
        /^[ \t]*content-range[ \t]*:/im.test(response.responseHeaders || '') ||
        typeof response.responseText !== 'string') invalid();
    let json;
    try {
      // Require a reported destination. Normalize query encoding, preserving
      // parameter order, duplicates and the distinction between '+' and '%2B'.
      const actual = new URL(response.finalUrl), expected = new URL(expectedUrl);
      if (actual.username || actual.password || actual.hash || actual.origin !== expected.origin ||
          actual.pathname !== expected.pathname || actual.searchParams.toString() !== expected.searchParams.toString()) invalid();
      json = JSON.parse(response.responseText);
    } catch (_) { invalid(); } // Never propagate an address or response fragment.

    const record = value => value && typeof value === 'object' && !Array.isArray(value) &&
      !['error','odata.error','@odata.error'].some(key => Object.hasOwn(value,key));
    if (!record(json) || Object.hasOwn(json,'results') ||
        (Object.hasOwn(json,'d') && (!record(json.d) || Object.hasOwn(json,'value') ||
          Object.hasOwn(json,'Email') || Object.hasOwn(json.d,'value')))) invalid();
    const data = json.d ?? json;
    const list = json.d ? 'results' : 'value';
    if (Object.hasOwn(data,list)) {
      if (Object.hasOwn(data,'Email') || !Array.isArray(data[list]) || !data[list].every(record)) invalid();
    } else if (!Object.hasOwn(data,'Email')) invalid();
    return json;
  }

  function isSharePointLoginRedirect(response) {
    return /^https:\/\/(?:login\.(?:microsoftonline\.com|windows\.net)|[^/]*\.sharepoint\.com\/.*Authenticate)/i.test(response.finalUrl || '');
  }

  function clearIncomingCallAccess(requestId) {
    incomingCallIdentityApplied = requestId;
    incomingCallAccountGeneration++;
    incomingCallUserEmail = '';
    incomingCallUserEmailCheckedAt = 0;
    removeIncomingCallCard();
    invalidateIPnordicGuideAccount();
    paintIPnordicSetupStatus('login');
  }

  function phoneAccountFresh() {
    const at = incomingCallUserEmailCheckedAt, current = now();
    return Number.isSafeInteger(at) && at > 0 && at <= current && current - at < 60000;
  }

  function sharePointAccountEmail(response,url) {
    const json = requireCompleteSharePointRead(response,url);
    const raw = (json.d ?? json).Email;
    if (typeof raw !== 'string' || raw.length > 254 || /[\u0000-\u001f\u007f]/.test(raw) ||
        !/^[^\s@<>,;]+@[^\s@<>,;.]+(?:\.[^\s@<>,;.]+)+$/u.test(raw.trim()) ||
        [json,json.d].some(page => page && ['__next','odata.nextLink','@odata.nextLink','__count','odata.count','@odata.count']
          .some(key=>Object.hasOwn(page,key)))) throw new Error('TP_CALL_INCOMPLETE');
    return raw.trim();
  }

  async function getIncomingCallUserEmail(force = false, checkId) {
    if (!force && incomingCallUserEmail && phoneAccountFresh()) return incomingCallUserEmail;
    const started = getIncomingCallAccount();
    const requestId = ++incomingCallIdentityRequest;
    let email;
    try {
      const url = TP_CALL_QUEUE.spSite.replace(/\/$/, '') + '/_api/web/currentuser?$select=Email';
      const response = await gmRequest({
        url, spAuto:!force, trace:{step:'account',checkId:checkId || diagnostics.nextCheck()},
        headers: { 'Accept': 'application/json;odata=nometadata', 'Cache-Control': 'no-cache' }
      });
      email = sharePointAccountEmail(response,url).toLocaleLowerCase('da');
    } catch (error) {
      if (requestId < incomingCallIdentityApplied) throw new Error('TP_CALL_IDENTITY_SUPERSEDED');
      if (isIncomingCallLoginError(error)) clearIncomingCallAccess(requestId);
      else incomingCallUserEmailCheckedAt = 0;
      throw error;
    }
    if (requestId < incomingCallIdentityApplied) {
      // Initial discovery advances the generation once. A switch or sign-out ends that session.
      if (!incomingCallUserEmail) throw new Error('SP_LOGIN_REQUIRED');
      const sameGeneration = started.generation + (started.email ? 0 : 1) === incomingCallAccountGeneration;
      if (email === incomingCallUserEmail && sameGeneration && phoneAccountFresh()) return email;
      throw new Error('TP_CALL_ACCOUNT_CHANGED');
    }
    incomingCallIdentityApplied = requestId;
    const changed = email !== incomingCallUserEmail;
    if (changed) incomingCallAccountGeneration++;
    incomingCallUserEmail = email;
    incomingCallUserEmailCheckedAt = now();
    if (changed) {
      removeIncomingCallCard();
      invalidateIPnordicGuideAccount();
      paintIPnordicSetupStatus('account');
    }
    return email;
  }

  function validateIPnordicSetupConfig(value) {
    const config = typeof value === 'string' ? JSON.parse(value) : value;
    if (!config || typeof config !== 'object') throw new Error('IPnordic-opsætningen mangler');
    const url = normalizeText(config.url);
    const description = String(config.description || '').trim();
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch (_) {
      throw new Error('IPnordic-linket er ugyldigt');
    }
    if (
      parsedUrl.protocol !== 'https:' ||
      !parsedUrl.hostname.endsWith('.api.powerplatform.com') ||
      !url.includes('<%CallerNumber%>') ||
      !url.includes('<%OwnEmail%>')
    ) {
      throw new Error('IPnordic-linket er ikke godkendt');
    }
    if (!description || description.length > 2000) throw new Error('IPnordic-beskrivelsen mangler');
    return {
      version: clampInteger(config.version, 1),
      url,
      description,
      autoRun: config.autoRun !== false,
      direction: normalizeText(config.direction) || 'Indgående',
      event: normalizeText(config.event) || 'Opkalds start',
      type: normalizeText(config.type) || 'HTTP metoder',
      method: normalizeText(config.method).toUpperCase() || 'POST',
      scope: normalizeText(config.scope) || 'Delte medarbejdere'
    };
  }

  async function getIPnordicSetupConfig(forceRefresh = false) {
    if (ipnordicSetupConfigCache && !forceRefresh) return ipnordicSetupConfigCache;
    const filter = encodeURIComponent("Title eq '" + odataQuote(TP_IPNORDIC_SETUP.itemTitle) + "'");
    const url = spListBaseUrl()
      + '/items?$select=Id,Title,' + encodeURIComponent(TP_IPNORDIC_SETUP.dataField)
      + '&$filter=' + filter + '&$top=2';
    const response = await gmRequest({
      url, trace:{step:'setup',checkId:diagnostics.nextCheck()},
      headers: { 'Accept': 'application/json;odata=nometadata' }
    });
    const rows = readSettingsRows(response,url,TP_IPNORDIC_SETUP.itemTitle);
    if (rows.length !== 1) {
      throw new Error('IPnordicSetup kunne ikke bekræftes entydigt i SharePoint');
    }
    ipnordicSetupConfigCache = validateIPnordicSetupConfig(rows[0][TP_IPNORDIC_SETUP.dataField]);
    return ipnordicSetupConfigCache;
  }

  function getIPnordicVerification() {
    const saved = loadJson(TP_IPNORDIC_SETUP.verifiedKey, null);
    if (!saved || !clampInteger(saved.verifiedAt, 0)) return null;
    return {
      verifiedAt: clampInteger(saved.verifiedAt, 0),
      ...(Number.isSafeInteger(saved.createdAt) && saved.createdAt > 0 ? {createdAt:saved.createdAt} : {}),
      email: normalizeText(saved.email).toLocaleLowerCase('da'),
      eventId: normalizeText(saved.eventId)
    };
  }

  // A fresh SharePoint read does not prove that the PC forwarded a call.
  function phoneStatusFresh(at, current = now()) {
    return Number.isSafeInteger(at) && at > 0 && at <= current && current - at <= TP_CALL_QUEUE.pollMs * 3;
  }

  // A delay or an unresolved single row is not a failure of the phone service.
  // Keep the indicator local and free of account and call data.
  let criticalPhoneIssue = '';
  function phoneIssueForDrift(state) {
    if (state === 'login') return 'Log ind på SharePoint';
    if (state === 'blocked') return 'Adgangen til opkaldskøen kan ikke bekræftes';
    if (state === 'delayed') return '';
    if (!incomingCallUserEmail) return state === 'storage' ? criticalPhoneIssue : '';
    // A pending lookup can keep the display waiting after a queue error
    // has cleared. Only the recorded, unresolved error can raise the badge.
    const health = readPhoneHealth(incomingCallUserEmail);
    if (!health.waiting || health.delayed || !health.errorAt || health.errorAt > now()) return '';
    switch (health.error) {
      case 'login': return 'Log ind på SharePoint';
      case 'queue': return 'Adgangen til opkaldskøen kan ikke bekræftes';
      case 'exhausted': return 'Nummeropslaget mislykkedes efter sidste forsøg';
      default: return '';
    }
  }

  function paintIPnordicSetupStatus(state = 'idle') {
    const issue = phoneIssueForDrift(state);
    if (criticalPhoneIssue !== issue) {
      criticalPhoneIssue = issue;
      paintPollingHealth();
    }
    const status = document.getElementById('tpIPnordicStatus');
    if (!status) return;
    if (status.closest('#tpDeliveryStatus')) {
      // Only Drift's independently confirmed account can populate its row.
      status._tpRefresh?.(state);
      return;
    }
    renderPhoneSetup(status,document.getElementById('tpIPnordicSetupBtn'),incomingCallUserEmail,state);
  }

  function renderPhoneSetup(status, button, email, state = 'idle') {
    const verified = getIPnordicVerification();
    status.removeAttribute('title');
    clearTimeout(status._tpExpiry);
    status.dataset.current = 'false';
    const own = !!(verified && verified.verifiedAt <= now() && email && verified.email === email);
    const health = own && getPhoneHealth(email);
    status.removeAttribute('data-delayed');
    if (state === 'delayed' || (state !== 'login' && state !== 'error' && health?.delayed)) {
      status.dataset.delayed = 'true';
      status.textContent = 'forsinket';
      status.title = 'Forsinket · prøver igen';
      status.style.color = '#915600';
      if (button) button.textContent = own ? 'Tjek' : 'Opsæt';
      return;
    }
    if (own && state !== 'login' && state !== 'error') {
      const current = now();
      const checked = phoneStatusFresh(health.checkedAt,current);
      const recent = phoneStatusFresh(verified.verifiedAt,current);
      const ready = recent && (checked || !health.checkedAt);
      const ok = !health.waiting && checked;
      status.textContent = health.pendingLookup ? 'afventer' : health.waiting ? 'kræver kontrol' : ready ? 'klar' : ok ? 'OK' : 'afventer';
      status.title = (ok ? 'Forbindelse til SharePoint OK. ' : '') +
        'Sidst behandlet ' + new Date(verified.verifiedAt).toLocaleString('da-DK') + '.';
      status.dataset.current = String(ok);
      status.style.color = health.waiting ? '#9a6a0d' : ok ? '#126957' : '#505f75';
      if (!status._tpRefresh && (ok || (ready && !health.waiting))) {
        const last = ready ? Math.min(verified.verifiedAt, health.checkedAt || Infinity) : health.checkedAt;
        status._tpExpiry = setTimeout(() => {
          if (status.isConnected) paintIPnordicSetupStatus('ready');
        }, Math.max(1, last + TP_CALL_QUEUE.pollMs * 3 + 1 - current));
      }
      if (button) button.textContent = 'Tjek';
      return;
    }
    const states = {
      checking: ['kontrollerer…', '#777'],
      ready: ['ikke testet', '#9a6a0d'],
      login: ['login', '#a33'],
      error: ['fejl', '#a33'],
      idle: ['ikke testet', '#9a6a0d']
    };
    const current = states[state] || states.idle;
    status.textContent = current[0];
    status.style.color = current[1];
    if (button) button.textContent = 'Opsæt';
  }

  function markIPnordicVerified(email = incomingCallUserEmail, eventId = '', createdAt) {
    const verification = {
      verifiedAt: now(),
      ...(Number.isSafeInteger(createdAt) && createdAt > 0 ? {createdAt} : {}),
      email: normalizeText(email).toLocaleLowerCase('da'),
      eventId: normalizeText(eventId)
    };
    saveJson(TP_IPNORDIC_SETUP.verifiedKey, verification);
    paintIPnordicSetupStatus('ready');
    try {
      globalThis.dispatchEvent(new CustomEvent(TP_IPNORDIC_SETUP.verificationEvent, { detail: verification }));
    } catch (_) {}
    return verification;
  }

  // Track only the automatic queue GET. A profile lookup, an account refresh
  // or a manual lookup of one id must never extend the routine mail delay.
  let activePhoneQueueRead = null;
  function getPhoneQueueStartedAt() { return activePhoneQueueRead?.at || 0; }

  async function fetchIncomingCallQueueItems(email, state = ensureIncomingCallQueueState(email), exactId = 0, checkId = diagnostics.nextCheck()) {
    const filter = encodeURIComponent("RecipientEmail eq '" + odataQuote(email) + "'"
      + (exactId ? ' and Id eq ' + exactId : state.ready ? ' and Id gt ' + clampInteger(state.lastId, 0) : ''));
    const url = incomingCallQueueListBaseUrl()
      + '/items?$select=Id,CallerNumber,RecipientEmail,Created'
      + '&$filter=' + filter
      + '&$orderby=Id%20' + (state.ready ? 'asc' : 'desc') + '&$top=' + (exactId ? 2 : TP_CALL_QUEUE.batchSize);
    const read = exactId ? null : {at:now()};
    if (read) activePhoneQueueRead = read;
    let response;
    try {
      response = await gmRequest({
        url, spAuto:!exactId, trace:{step:'queue',checkId},
        headers: { 'Accept': 'application/json;odata=nometadata' }
      });
    } finally {
      if (read && activePhoneQueueRead === read) {
        activePhoneQueueRead = null;
        phoneQueueReadFinished();
      }
    }
    const json = requireCompleteSharePointRead(response,url);
    const rows = json.value ?? json.d?.results;
    const limit = exactId ? 2 : TP_CALL_QUEUE.batchSize;
    // A continuation is usable only on a full page, where phoneBatch advances by Id.
    // A partial response must never move the cursor or count as a successful poll.
    if (!Array.isArray(rows) || rows.length > limit ||
        rows.some(r=>!Number.isSafeInteger(r?.Id) || r.Id<=0) || new Set(rows.map(r=>r.Id)).size!==rows.length) {
      throw new Error('TP_CALL_INCOMPLETE');
    }
    let count, next;
    for (const page of [json,json.d].filter(Boolean)) {
      for (const key of ['__count','odata.count','@odata.count']) {
        if (!Object.hasOwn(page,key)) continue;
        const value = page[key];
        const total = typeof value==='string' && /^\d+$/.test(value) ? Number(value) : value;
        if (!Number.isSafeInteger(total) || total < rows.length || (rows.length < limit && total !== rows.length) ||
            (count !== undefined && count !== total)) throw new Error('TP_CALL_INCOMPLETE');
        count = total;
      }
      for (const key of ['__next','odata.nextLink','@odata.nextLink']) {
        if (!Object.hasOwn(page,key)) continue;
        const link = page[key];
        if (rows.length < limit || typeof link !== 'string' || !link.trim() ||
            (next && next !== link)) throw new Error('TP_CALL_INCOMPLETE');
        next = link;
      }
    }
    if (next && count === rows.length) throw new Error('TP_CALL_INCOMPLETE');
    // Validate the entire batch before computing its cursor. Filtering individual
    // rows could silently skip an earlier event on the next poll.
    const recipient = normalizeText(email).toLocaleLowerCase('da');
    if (!recipient || rows.some(row => typeof row?.RecipientEmail !== 'string'
        || normalizeText(row.RecipientEmail).toLocaleLowerCase('da') !== recipient)) {
      throw new Error('TP_CALL_RECIPIENT_MISMATCH');
    }
    if (exactId && (rows.length !== 1 || rows[0].Id !== exactId)) throw new Error('TP_CALL_EVENT_MISMATCH');
    return rows
      .map(row => ({
        id: clampInteger(row.Id, 0),
        phone: typeof row.CallerNumber === 'string' ? normalizePhoneNumber(row.CallerNumber) : '',
        missingNumber: row.CallerNumber == null || (typeof row.CallerNumber === 'string' && !row.CallerNumber.trim()),
        queueTagged: typeof row.CallerNumber === 'string' && hasIncomingQueueSuffix(row.CallerNumber),
        createdAt: phoneCreatedAt(row.Created)
      }))
      .filter(row => row.id > 0);
  }

  function phoneCreatedAt(value) {
    // SharePoint supplies an ISO instant. Date.parse also accepts local dates,
    // arrays, and calendar overflows, none of which identify a reliable call.
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return 0;
    const instant = Date.parse(value);
    if (!Number.isFinite(instant)) return 0;
    const date = value.slice(0,10);
    return new Date(date+'T00:00:00Z').toISOString().startsWith(date) ? instant : 0;
  }

  function knownPhoneTime(row, referenceTime = now()) {
    return Number.isSafeInteger(row.createdAt) && row.createdAt > 0 && row.createdAt <= referenceTime + 60000;
  }

  function selectPendingIncomingCallRows(rows, state, referenceTime = now()) {
    const initialCutoff = clampInteger(state?.initializedAt, 0) - 2000;
    const recentCutoff = referenceTime - TP_CALL_QUEUE.notificationMaxAgeMs;
    return rows
      .filter(row => row.phone)
      .filter(row => row.id > clampInteger(state?.lastId, 0))
      .filter(row => state?.ready === true || row.createdAt >= initialCutoff)
      .filter(row => knownPhoneTime(row,referenceTime) && row.createdAt >= recentCutoff)
      .sort((a, b) => a.id - b.id);
  }

  function notifyIncomingCallQueueError(error) {
    const time = now();
    if (time - incomingCallQueueErrorNotifiedAt < 60 * 60 * 1000) return;
    incomingCallQueueErrorNotifiedAt = time;
    console.warn('[TP][CALL] SharePoint-opkald kunne ikke hentes', diagnostics.errorKind(error));
    showToast('IPnordic-opkald er midlertidigt afbrudt. Log ind paa SharePoint.');
  }

  // Card transfer is separate from polling. A focused tab re-reads exactly one
  // row under its own confirmed account. No link, number or name is broadcast.
  const PHONE_HEALTH_KEY = INCOMING_CALL_QUEUE_STATE_KEY;
  const PHONE_CARD_KEY = 'tpCallCardV8';
  const PHONE_FOCUS_KEY = 'tpCallFocusV8';
  let phoneFocusReady = false, phoneTransfer = null;
  const phoneHasFocus = () => !document.hidden && document.hasFocus();
  function anotherPhoneWindowFocused() {
    const active = loadJson(PHONE_FOCUS_KEY, null);
    return !phoneHasFocus() && active?.owner && active.owner !== TAB_ID &&
      Number.isSafeInteger(active.at) && now()-active.at < 15000 && active.at <= now()+1000;
  }

  function dismissPhoneCard(card) {
    const token = card?._tpCallToken;
    if (token && token === loadJson(PHONE_CARD_KEY, null)?.token) localStorage.removeItem(PHONE_CARD_KEY);
  }

  function bindPhoneCard(card, marker) {
    card._tpCallToken = marker.token;
    clearTimeout(card._tpTimer);
    card._tpTimer = setTimeout(() => {
      if (!card.isConnected) return;
      dismissPhoneCard(card);
      removeIncomingCallCard();
    }, Math.max(0, marker.until - now()));
    saveJson(PHONE_CARD_KEY, marker);
  }

  function publishPhoneCard(result, row, verification, otherCount = 0) {
    if (!result.card?.isConnected) return;
    const count = showOtherCallCount(result.card,otherCount);
    if (!phoneFocusReady) return;
    phoneTransfer = null;
    const token = TAB_ID + ':' + row.id + ':' + verification.verifiedAt;
    bindPhoneCard(result.card, {
      token, id:row.id, at:verification.verifiedAt, owner:TAB_ID, initial:true, otherCount:count,
      until:verification.verifiedAt + (result.matches ? INCOMING_CALL_CARD_MS : 8000)
    });
  }

  function validPhoneMarker(marker, email) {
    if (!marker || !Number.isSafeInteger(marker.id) || marker.id < 1 ||
        typeof marker.token !== 'string' || typeof marker.owner !== 'string' ||
        !Number.isSafeInteger(marker.at) || !Number.isSafeInteger(marker.until) ||
        marker.until <= now() || marker.until > marker.at + INCOMING_CALL_CARD_MS ||
        marker.at > now() + 1000) return false;
    const verified = getIPnordicVerification();
    const queue = loadJson(INCOMING_CALL_QUEUE_STATE_KEY,null);
    return !!email && verified?.email === email && verified.verifiedAt === marker.at &&
      verified.eventId === 'sharepoint:' + marker.id && queue?.email === email &&
      queue.lastId >= marker.id && !queue.retry;
  }

  function stopPhoneTransfer() {
    // Drop in-flight results and any retry. Refocusing must not start another
    // lookup for this owner, even if the previous POST never answered.
    const marker = phoneTransfer?.marker;
    if (!marker || marker.until <= now()) phoneTransfer = null;
    else if (phoneTransfer.account) {
      phoneTransfer = {marker:{token:marker.token,owner:marker.owner,until:marker.until}};
    }
  }

  async function takePhoneCard(marker, retry = null) {
    if (!marker || typeof marker.token !== 'string') return;
    if (!retry && phoneTransfer?.marker.token === marker.token && phoneTransfer.marker.owner === marker.owner) return;
    const transfer = retry || {marker,email:getIPnordicVerification()?.email,account:getIncomingCallAccount()};
    const current = () => {
      const latest = loadJson(PHONE_CARD_KEY, null);
      return phoneHasFocus() && !hasNewerLeader() && latest?.token === marker.token && latest.owner === marker.owner &&
        latest.id === marker.id && latest.at === marker.at && latest.until === marker.until &&
        validPhoneMarker(latest,transfer.email);
    };
    if (marker.owner === TAB_ID || !current() || (retry && phoneTransfer !== retry)) return;
    phoneTransfer = transfer;
    const checkId = diagnostics.nextCheck();
    let mayRetry = !retry;
    try {
      if (retry && (retry.account.generation !== incomingCallAccountGeneration ||
          retry.account.email !== incomingCallUserEmail)) return;
      const email = await getIncomingCallUserEmail(true,checkId);
      transfer.account = getIncomingCallAccount();
      const confirmed = () => phoneTransfer === transfer && current() && email === transfer.email &&
        isIncomingCallAccountCurrent(transfer.account);
      if (!confirmed()) return;
      const [row] = await fetchIncomingCallQueueItems(email, {}, marker.id, checkId);
      if (!confirmed() || !row?.phone || row.id !== marker.id || !knownPhoneTime(row) ||
          row.createdAt < now() - TP_CALL_QUEUE.notificationMaxAgeMs) return;
      // Only the two SharePoint GETs can be retried. Never repeat the lookup POST.
      mayRetry = false;
      const matches = await fetchIncomingCallMatches(row.phone,checkId);
      if (!confirmed()) return;
      const card = showIncomingCallCard({phone:row.phone,matches});
      const otherCount = showOtherCallCount(card,marker.otherCount);
      bindPhoneCard(card, {token:marker.token,id:marker.id,at:marker.at,until:marker.until,
        owner:TAB_ID,initial:false,otherCount});
      phoneTransfer = null;
    } catch (error) {
      // No new event, claim, OS notification or verification on a focus change.
      if (phoneTransfer !== transfer || !current()) return;
      // These explicit reads do not retain a server's Retry-After header.
      transfer.waiting = mayRetry && temporaryReadError(error) && !error?.spDeferred && ![429,503].includes(error?.status);
      diagnostics.record('phone','error',{checkId,outcome:diagnostics.errorKind(error)},true);
    } finally {
      if (phoneTransfer === transfer && !transfer.waiting) stopPhoneTransfer();
    }
  }

  function expirePhoneTransfer(latest) {
    const marker = phoneTransfer?.marker;
    if (marker && (marker.until <= now() || marker.token !== latest?.token || marker.owner !== latest?.owner)) {
      phoneTransfer = null;
    }
  }

  function refreshPhoneFocus() {
    if (!phoneFocusReady || !phoneHasFocus() || hasNewerLeader()) {
      stopPhoneTransfer();
      return;
    }
    const active = loadJson(PHONE_FOCUS_KEY,null);
    if (active?.owner !== TAB_ID || now()-active.at >= 9000) saveJson(PHONE_FOCUS_KEY,{owner:TAB_ID,at:now()});
    if (phoneTransfer) expirePhoneTransfer(loadJson(PHONE_CARD_KEY,null));
    if (phoneTransfer?.waiting) {
      phoneTransfer.waiting = false;
      if (!diagnostics.spWait('account') && !diagnostics.spWait('queue')) {
        return takePhoneCard(phoneTransfer.marker,phoneTransfer);
      }
      stopPhoneTransfer();
    }
  }

  function initIncomingCallFocus() {
    if (phoneFocusReady) return;
    phoneFocusReady = true;
    const leave = () => {
      stopPhoneTransfer();
      if (loadJson(PHONE_FOCUS_KEY,null)?.owner === TAB_ID) localStorage.removeItem(PHONE_FOCUS_KEY);
    };
    const sync = (allowTransfer = true) => {
      const marker = loadJson(PHONE_CARD_KEY,null);
      expirePhoneTransfer(marker);
      const card = document.getElementById('tpIncomingCallCard');
      if (card?._tpCallToken && (marker?.owner !== TAB_ID || marker.token !== card._tpCallToken ||
          !validPhoneMarker(marker,incomingCallUserEmail))) removeIncomingCallCard();
      if (marker && allowTransfer && phoneHasFocus()) void takePhoneCard(marker);
    };
    const focus = () => {
      if (!phoneHasFocus() || hasNewerLeader()) { leave(); return; }
      saveJson(PHONE_FOCUS_KEY,{owner:TAB_ID,at:now()});
      sync();
    };
    // Lease renewal runs on the existing polling heartbeat, not another timer.
    globalThis.addEventListener('focus',focus);
    globalThis.addEventListener('pageshow',focus);
    globalThis.addEventListener('blur',leave);
    globalThis.addEventListener('pagehide',leave);
    document.addEventListener('visibilitychange',focus);
    globalThis.addEventListener('storage',e=>{
      if (e.key === PHONE_CARD_KEY) sync(loadJson(PHONE_CARD_KEY,null)?.initial === true);
      else if (e.key === TP_IPNORDIC_SETUP.verifiedKey || e.key === null) sync(false);
      else if (e.key === PHONE_HEALTH_KEY && document.getElementById('tpIncomingCallCard')?._tpCallToken) sync(false);
    });
    focus();
  }

  // Health belongs to the existing per-account cursor. Never copy account data
  // into diagnostics or infer that the PBX is healthy from an empty queue.
  function getPhoneHealth(email) {
    return readPhoneHealth(email, true);
  }

  function readPhoneHealth(email, forDisplay = false) {
    const saved = loadJson(PHONE_HEALTH_KEY,null);
    const key = normalizeText(email).toLocaleLowerCase('da');
    const data = key && saved?.email === key ? saved.health : null;
    const time = n => Number.isSafeInteger(n) && n > 0 && n <= now() + 60000 ? n : 0;
    const verified = getIPnordicVerification();
    const handled = key && verified?.email === key && /^sharepoint:\d+$/.test(verified.eventId) ? verified.verifiedAt : 0;
    const error = ['queue','login','lookup','busy','missing','exhausted','time'].includes(data?.error) ? data.error : '';
    // A recovered queue can still have an outstanding number lookup.
    // Derive this for display only. Preserve the last recorded error and retry data.
    const pending = forDisplay && key && saved?.email === key &&
      Number.isSafeInteger(saved.retry?.id) && saved.retry.id > saved.lastId;
    return {checkedAt:time(data?.checkedAt),receivedAt:time(data?.receivedAt),
      handledAt:Math.max(time(data?.handledAt),time(handled)),errorAt:time(data?.errorAt),
      ...(error==='queue' && data.waiting===true && data.delayed===true ? {delayed:true} : {}),
      ...(pending && data?.waiting!==true ? {pendingLookup:true} : {}),
      error,waiting:!!pending || (!!error && data?.waiting===true)};
  }

  function phoneIssue(health, error) {
    delete health.delayed;
    health.error = error;
    health.errorAt = now();
    health.waiting = true;
  }

  function recordQueueFailure(email, error, delayed = false) {
    const state = loadJson(PHONE_HEALTH_KEY,null);
    if (!email || state?.email !== email) return;
    const health = readPhoneHealth(email);
    phoneIssue(health, error);
    if (delayed && error === 'queue') health.delayed = true;
    saveJson(PHONE_HEALTH_KEY,{...state,health});
  }

  // A full first page is not proof that we have seen the newest call.
  // Read forward from its last id. Limit a single cycle even on a broken feed.
  async function phoneBatch(email, current, checkId, previous = []) {
    // When a number lookup is still pending, only ask for newer ids. Reusing
    // the original rows avoids counting or fetching unresolved ids twice.
    const state = previous.length
      ? {ready:true,lastId:Math.max(...previous.map(r=>r.id))}
      : ensureIncomingCallQueueState(email);
    const pages = 4 - Math.ceil(previous.length / TP_CALL_QUEUE.batchSize);
    if (!pages) return [];
    // Re-read uncertain ids within the regular bounded poll. A newer card
    // remains the high-water mark, so re-reading it cannot replay it.
    let after = (state.timeChecks || []).reduce((last,c)=>Math.min(last,c.id-1),state.lastId);
    const rows = await fetchIncomingCallQueueItems(email,{...state,lastId:after},0,checkId);
    if (previous.length && rows.some(r=>r.id<=after)) throw new Error('TP_CALL_NO_PROGRESS');
    if (!state.ready) return rows;
    let page = rows;
    for (let i=0; current() && page.length===TP_CALL_QUEUE.batchSize && i<pages-1; i++) {
      const highest = page.reduce((id,r)=>Math.max(id,r.id),after);
      if (highest <= after) throw new Error('TP_CALL_NO_PROGRESS');
      after = highest;
      page = await fetchIncomingCallQueueItems(email,{ready:true,lastId:after},0,checkId);
      if (page.some(r=>r.id<=after)) throw new Error('TP_CALL_NO_PROGRESS');
      rows.push(...page);
    }
    return rows;
  }

  // Classify once without awaiting a second lock between advancing the
  // cursor and publishing the card. Only the cleanup may have to wait.
  function earlierPhoneRows(rows) {
    const outgoing = pruneRecentOutgoingCalls(loadJson(OUTGOING_CALL_RECENT_KEY,[]));
    const earlier = [];
    for (const row of rows) {
      if (!knownPhoneTime(row) || row.createdAt < now() - TP_CALL_QUEUE.notificationMaxAgeMs) continue;
      const index = row.queueTagged ? -1 : outgoing.findIndex(entry=>entry.phone===row.phone);
      if (index < 0) earlier.push(row);
      else earlier.push({...row,outgoingAt:outgoing.splice(index,1)[0].ts});
    }
    return earlier;
  }

  // The primary card always belongs to the newest call. Independent earlier
  // events from the same poll retain their desktop alerts without replacing it.
  async function earlierPhoneAlerts(earlier, current, checkId) {
    const outgoing = earlier.filter(row=>row.outgoingAt);
    if (outgoing.length) await withCrossTabProcessLock('outgoing-call',()=>{
      if (!current()) return;
      const recent = pruneRecentOutgoingCalls(loadJson(OUTGOING_CALL_RECENT_KEY,[]));
      const before = recent.length;
      for (const row of outgoing) {
        // A newer click on the same number is a different outgoing call.
        const index = recent.findIndex(item=>item.phone===row.phone && item.ts===row.outgoingAt);
        if (index >= 0) recent.splice(index,1);
      }
      if (recent.length < before) saveJson(OUTGOING_CALL_RECENT_KEY,recent);
    });
    const rows = earlier.filter(row=>!row.outgoingAt);
    if (!rows.length || !shouldShowIncomingCallOsNotification() || anotherPhoneWindowFocused() ||
        globalThis.Notification?.permission !== 'granted') return;
    await mapLimit(rows,2, async row => {
      if (!current() || !shouldShowIncomingCallOsNotification() || anotherPhoneWindowFocused()) return;
      try {
        const matches = await fetchIncomingCallMatches(row.phone,checkId);
        if (!current() || !shouldShowIncomingCallOsNotification() || anotherPhoneWindowFocused()) return;
        showIncomingCallOsNotification(matches.length===1 ? matches[0] :
          {name:matches.length ? matches.length + ' mulige vikarer' : 'Nummeret blev ikke fundet'},row.phone);
      } catch (error) {
        if (current()) diagnostics.record('phone','error',{checkId,outcome:diagnostics.errorKind(error)},true);
      }
    });
  }

  // If a lookup spans another scheduled poll, one read may supersede that
  // lookup. Losing ownership invalidates the response, even on an A-B-A change.
  let outstandingPhoneLookup = null;
  // A number lookup can finish while its follow-up GET is still running.
  // Keep the read slot until that GET (including pagination) has settled.
  let newerPhoneReadInFlight = false;
  async function checkNewerPhoneRows() {
    const job=outstandingPhoneLookup;
    if (!job || newerPhoneReadInFlight || !job.current() || now()-job.start < TP_CALL_QUEUE.pollMs-100) return;
    newerPhoneReadInFlight=true;
    const started=now(), identity=incomingCallIdentityRequest;
    try {
      const rows=await phoneBatch(job.email,job.current,job.checkId,job.rows);
      if (!job.current() || !rows.length) return;
      const partial = rows.filter(r=>r.missingNumber || !knownPhoneTime(r));
      if (job === outstandingPhoneLookup) {
        job.rows = job.rows.concat(rows);
        if (rows.some(r=>r.phone && r.id>job.id && !job.excluded.has(r.id) && knownPhoneTime(r) &&
            r.createdAt>=now()-TP_CALL_QUEUE.notificationMaxAgeMs)) {
          job.interrupt(job.rows,started);
        } else {
          for (const row of partial) job.remember(row);
        }
      } else if (partial.length) {
        // The original lock has been released. Merge only new unresolved ids,
        // never the old snapshot, cursor or retry state.
        await withCrossTabProcessLock('incoming-call-queue',()=>{
          const saved=loadJson(INCOMING_CALL_QUEUE_STATE_KEY,null);
          if (!job.current() || saved?.email !== job.email) return;
          const timeChecks=ensureIncomingCallQueueState(job.email).timeChecks || [];
          for (const row of partial) {
            if (row.id > saved.lastId && !timeChecks.some(c=>c.id===row.id) &&
                timeChecks.length < 4*TP_CALL_QUEUE.batchSize) {
              timeChecks.push({id:row.id,attempts:1,baseline:!saved.ready});
            }
          }
          if (timeChecks.length) saveJson(INCOMING_CALL_QUEUE_STATE_KEY,{...saved,timeChecks});
        });
      }
    } catch (error) {
      // A late login failure still matters after the lookup has finished,
      // but cannot revoke a newer account confirmation.
      if (!job.current() || incomingCallIdentityApplied > identity) return;
      if (isIncomingCallLoginError(error)) {
        clearIncomingCallAccess(++incomingCallIdentityRequest);
        if (job === outstandingPhoneLookup) job.interrupt(null);
        recordQueueFailure(job.email,'login');
      } else {
        const delayed = temporaryReadError(error);
        recordQueueFailure(job.email,'queue',delayed);
        if (job === outstandingPhoneLookup) {
          job.queueFailure = {error:'queue',errorAt:now(),waiting:true,...(delayed ? {delayed:true} : {})};
        }
        paintIPnordicSetupStatus(delayed ? 'delayed' : 'blocked');
      }
    } finally { newerPhoneReadInFlight=false; }
  }

  // A retry is tied to one immutable queue id. While it waits, the query
  // continues to include newer rows. Never replay a superseded card.
  const PHONE_RETRY_DELAYS = [0, 15000, 30000];
  async function processPhoneRows(rows, account, generation, started, checkId) {
    const {email} = account;
    const current = () => isCurrentLeadership(generation) && isIncomingCallAccountCurrent(account);
    if (!current()) return 'stale';
    const state = ensureIncomingCallQueueState(email);
    const checks = new Map((state.timeChecks || []).map(c=>[c.id,c]));
    const saved = loadJson(INCOMING_CALL_QUEUE_STATE_KEY,null);
    const prior = saved?.retry;
    const excluded = new Set(Array.isArray(saved?.ignored) ? saved.ignored.filter(id=>Number.isSafeInteger(id) && id>state.lastId) : []);
    const eligible = [], timeChecks = [];
    // The first page is descending and may contain only undated rows.
    // The next ascending read must never bring older, unseen calls to life.
    const floor = !state.ready && rows.length >= TP_CALL_QUEUE.batchSize
      ? Math.min(...rows.map(row => row.id)) - 1 : state.lastId;
    let latestId = Math.max(state.lastId, floor), incomplete = '';
    // At most three scheduled rechecks. Persist only id, attempt and whether
    // the initial silent-start cutoff must still apply after correction.
    const recheck = (id,previous,reason='time') => {
      incomplete ||= reason;
      const attempts = (previous?.attempts || 0) + 1;
      if (attempts <= 3) timeChecks.push({id,attempts,baseline:previous?.baseline ?? !state.ready});
      else {
        // A failed lookup may hold the cursor back past the retry limit.
        excluded.add(id);
        latestId = Math.max(latestId,id);
      }
    };
    for (const row of rows) {
      const previous = checks.get(row.id);
      if (row.id <= state.lastId && !previous) continue;
      checks.delete(row.id);
      if (excluded.has(row.id)) {
        latestId = Math.max(latestId,row.id);
        continue;
      }
      if (!knownPhoneTime(row) || row.missingNumber) {
        recheck(row.id,previous,row.missingNumber?'missing':'time');
        continue;
      }
      if (!previous?.baseline || row.createdAt >= state.initializedAt-2000) eligible.push(row);
      latestId = Math.max(latestId,row.id);
    }
    for (const c of checks.values()) recheck(c.id,c);
    const correctedEarlier = selectPendingIncomingCallRows(eligible.filter(r=>r.id<=state.lastId),{...state,lastId:0});
    const seen = new Set();
    const pending = selectPendingIncomingCallRows(eligible,state).filter(r=>{
      if (excluded.has(r.id) || seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    });
    const health = readPhoneHealth(email);
    if (!incomplete) {
      health.checkedAt = now();
      diagnostics.spConfirmed?.('queue',checkId);
    }
    delete health.delayed;
    if (['queue','login','busy','time','missing'].includes(health.error)) health.waiting = false;
    const save = (lastId, retry) => {
      if (!current()) return;
      const ignored = [...excluded].filter(id=>id>lastId);
      const ready = state.ready || lastId > state.lastId || (!retry && !ignored.length && !pending.length);
      if (incomplete && !health.waiting) phoneIssue(health,incomplete);
      saveJson(INCOMING_CALL_QUEUE_STATE_KEY,{...state,email,ready,lastId,health,retry,
        timeChecks:timeChecks.length ? timeChecks : undefined,ignored:ignored.length?ignored:undefined});
    };
    diagnostics.record('phone','snapshot',{checkId,outcome:incomplete ? 'partial' : state.ready ? 'ok' : 'baseline',
      count:rows.length,pending:pending.length}, pending.length > 0);
    const missing = eligible.some(row=>!row.phone && row.id > state.lastId &&
      (state.ready || row.createdAt >= state.initializedAt - 2000) && row.createdAt >= now() - TP_CALL_QUEUE.notificationMaxAgeMs);
    if (missing && !pending.length) phoneIssue(health,'missing');
    for (const row of pending.reverse()) {
      if (!current()) return 'stale';
      const attempts = prior?.id === row.id ? clampInteger(prior.attempts,0) : 0;
      health.receivedAt = Math.max(health.receivedAt, row.createdAt);
      if (attempts && (attempts > PHONE_RETRY_DELAYS.length || prior.next > now())) {
        if (attempts > PHONE_RETRY_DELAYS.length && health.error !== 'exhausted') phoneIssue(health,'exhausted');
        save(state.lastId,prior);
        return 'deferred';
      }
      const eventId = 'sharepoint:' + row.id;
      let cancel;
      const interrupted = new Promise(resolve=>{cancel=resolve});
      const job = {id:row.id,rows,email,checkId,start:started,current,excluded,abandoned:false,
        remember(r) { recheck(r.id,undefined,r.missingNumber ? 'missing' : 'time'); },
        interrupt(rows,readAt) { this.readAt=readAt; this.abandoned=true; this.following=rows; cancel(null); }};
      const valid = () => current() && !job.abandoned;
      outstandingPhoneLookup = job;
      let result;
      try {
        result = await handleIncomingCall(row.phone,eventId,{
          queueTagged:row.queueTagged,account,checkId,current:valid,retry:attempts>0,interrupted
        });
      } finally { outstandingPhoneLookup=null; }
      if (job.following && current()) return processPhoneRows(job.following,account,generation,job.readAt,checkId);
      if (!current() || result.status === 'stale') return 'stale';
      if (result.status === 'ignored') {
        excluded.add(row.id);
        save(state.lastId,prior);
        continue;
      }
      if (result.status === 'busy' || result.status === 'duplicate') {
        // A 12-second claim only means another tab started the lookup.
        // On an interrupted reload the same row must still be readable later.
        phoneIssue(health,'busy');
        save(state.lastId,attempts ? prior : undefined);
        return 'busy';
      }
      if (result.status === 'failed') {
        const exhausted = attempts >= PHONE_RETRY_DELAYS.length;
        phoneIssue(health,exhausted?'exhausted':'lookup');
        save(state.lastId,{id:row.id,attempts:attempts+1,next:exhausted ? 0 : now()+PHONE_RETRY_DELAYS[attempts]});
        return 'failed';
      }
      if (result.status !== 'handled') return 'stale';
      health.handledAt = now();
      health.waiting = false;
      // The completed lookup belongs to an older successful read. It says
      // nothing about a later failed attempt to check for a newer call.
      if (job.queueFailure) Object.assign(health,job.queueFailure);
      save(latestId);
      const verification = markIPnordicVerified(email,eventId,row.createdAt);
      const others = pending.filter(item=>item.id<row.id && item.id !== prior?.id);
      const earlier = earlierPhoneRows(others.concat(correctedEarlier));
      publishPhoneCard(result,row,verification,earlier.filter(item=>!item.outgoingAt).length);
      return {earlier};
    }
    if (prior?.id > latestId && !pending.length) save(state.lastId,prior);
    else save(latestId);
    return correctedEarlier.length ? {earlier:earlierPhoneRows(correctedEarlier)} : 'empty';
  }

  // Only consecutive full queue and account timeouts in one clock session qualify.
  // The next actual poll consumes the marker, even when it fails for another reason.
  let priorPhoneQueueTimeout = null;
  async function pollIncomingCalls(recover) {
    const generation = getLeadershipGeneration();
    if (generation && incomingCallPollInFlight && outstandingPhoneLookup && !newerPhoneReadInFlight) return checkNewerPhoneRows();
    if (!generation || incomingCallPollInFlight || newerPhoneReadInFlight) {
      diagnostics.spSkip?.('queue',generation ? 'inflight' : 'follower');
      diagnostics.record('phone','skip',{outcome:generation ? 'inflight' : 'follower'});
      return;
    }
    const previous = priorPhoneQueueTimeout;
    priorPhoneQueueTimeout = null;
    // A server pause on the queue must not turn every tick into another account request.
    // The usual next tick revalidates the account after a failed read.
    for (const step of ['queue','account']) {
      if (diagnostics.spWait?.(step)>0) {
        diagnostics.spSkip?.(step,'retryAfter');
        return;
      }
    }
    incomingCallPollInFlight = true;
    const checkId = diagnostics.nextCheck();
    const finishDiagnostic = diagnostics.begin('phone',5000,'operation',{checkId});
    let pollError = null;
    let account = null;
    let readingQueue = false;
    const identity = incomingCallIdentityRequest;
    const priorAccount = incomingCallUserEmail;
    const started = now();
    let followup;
    try {
      const email = await getIncomingCallUserEmail(false,checkId);
      account = getIncomingCallAccount();
      if (email !== account.email || !isIncomingCallAccountCurrent(account) || !isCurrentLeadership(generation)) return;
      const current = () => isCurrentLeadership(generation) && isIncomingCallAccountCurrent(account);
      readingQueue = true;
      const rows = await phoneBatch(email,current,checkId);
      readingQueue = false;
      if (!current()) return;
      const result = await withCrossTabProcessLock('incoming-call-queue',()=>processPhoneRows(rows,account,generation,started,checkId));
      if (result?.earlier?.length) followup = () => earlierPhoneAlerts(result.earlier,current,checkId);
      if (!current() || result==='stale') return;
      if (!result) recordQueueFailure(email,'busy');
      if (result==='failed') pollError = new Error('TP_CALL_LOOKUP_FAILED');
      paintIPnordicSetupStatus(pollError ? 'error' : 'ready');
    } catch (error) {
      if (!isCurrentLeadership(generation) || (account && !isIncomingCallAccountCurrent(account)) ||
        error?.message === 'TP_CALL_ACCOUNT_CHANGED' || error?.message === 'TP_CALL_IDENTITY_SUPERSEDED') return;
      pollError = error;
      incomingCallUserEmailCheckedAt = 0;
      recordQueueFailure(account?.email || priorAccount,isIncomingCallLoginError(error)?'login':'queue',temporaryReadError(error));
      if (isIncomingCallLoginError(error)) {
        if (account) clearIncomingCallAccess(++incomingCallIdentityRequest);
        notifyIncomingCallQueueError(error);
      } else {
        paintIPnordicSetupStatus(temporaryReadError(error) ? 'delayed' : 'blocked');
      }
      if (typeof recover==='function' && error?.message==='Timeout' && !error.status &&
          now()-started >= FETCH_TIMEOUT_MS-50) {
        if (readingQueue) {
          priorPhoneQueueTimeout = {recover,account,generation,identity:incomingCallIdentityRequest,at:now()};
        } else if (!account && previous?.recover===recover && previous.generation===generation &&
            previous.identity===identity && started>=previous.at && started-previous.at<=TP_CALL_QUEUE.pollMs) {
          // A manual account check, even for the same address, invalidates the shortcut.
          recover(() => !incomingCallPollInFlight && isCurrentLeadership(generation) &&
            isIncomingCallAccountCurrent(previous.account) && incomingCallIdentityRequest===identity+1 &&
            !diagnostics.spWait?.('queue') && !diagnostics.spWait?.('account'));
        }
      }
    } finally {
      incomingCallPollInFlight = false;
      finishDiagnostic(pollError);
    }
    // Never hold the leader's queue lock or the poll guard for an earlier
    // desktop alert. A later poll can deliver new work while these resolve.
    if (followup) await followup();
  }
  const TOAST_EVENT_TTL_MS = 30000;
  let toastCleanupTimer = null, toastBroadcastInitialized = false;

  function parseToastBroadcast(raw) {
    if (typeof raw !== 'string' || raw.length > 2048) return null;
    try {
      const data = JSON.parse(raw);
      if (!data || Array.isArray(data) || Object.keys(data).sort().join(',') !== 'id,message,ts,type'
          || typeof data.id !== 'string' || !/^[a-z0-9_-]{1,96}$/i.test(data.id)
          || !['msg','int','mail'].includes(data.type)
          || typeof data.message !== 'string' || !data.message.length || data.message.length > 260
          || !Number.isSafeInteger(data.ts) || data.ts <= 0) return null;
      return data;
    } catch (_) { return null; }
  }

  function cleanupToastBroadcast() {
    clearTimeout(toastCleanupTimer);
    toastCleanupTimer = null;
    try {
      const raw = localStorage.getItem(TOAST_EVT_KEY);
      if (raw === null) return;
      const data = parseToastBroadcast(raw), age = data ? Date.now() - data.ts : -1;
      if (!data || age < 0 || age >= TOAST_EVENT_TTL_MS) {
        if (localStorage.getItem(TOAST_EVT_KEY) === raw) localStorage.removeItem(TOAST_EVT_KEY);
        return;
      }
      toastCleanupTimer = setTimeout(() => {
        toastCleanupTimer = null;
        // A timer for an older event must not remove a newer tab's transport payload.
        try { if (localStorage.getItem(TOAST_EVT_KEY) === raw) cleanupToastBroadcast(); } catch (_) {}
      }, TOAST_EVENT_TTL_MS - age);
    } catch (_) {}
  }

  function broadcastToast(type, message) {
    try {
      const raw = JSON.stringify({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        type,
        message: truncateText(message, 260),
        ts: Date.now()
      });
      if (!parseToastBroadcast(raw)) return;
      localStorage.setItem(TOAST_EVT_KEY, raw);
      cleanupToastBroadcast();
    } catch (_) {}
  }

  function initToastBroadcast() {
    if (toastBroadcastInitialized) return;
    toastBroadcastInitialized = true;
    cleanupToastBroadcast();
    window.addEventListener('pageshow', cleanupToastBroadcast);
    document.addEventListener('visibilitychange', cleanupToastBroadcast);
    window.addEventListener('storage', event => {
      if (event.key === TOAST_EVT_KEY) {
        cleanupToastBroadcast();
        try {
          const data = parseToastBroadcast(event.newValue);
          if (!data || Date.now() < data.ts || Date.now() - data.ts >= TOAST_EVENT_TTL_MS) return;
          const seenKey = 'tpToastSeen_' + data.id;
          if (sessionStorage.getItem(seenKey)) return;
          sessionStorage.setItem(seenKey, '1');
          if (!document.hidden) showDomToast(data.message);
        } catch (_) {}
      }
      if (event.key === ST_MSG_KEY && event.newValue) {
        try { updateMessageBadge(messageBadgeTotal(JSON.parse(event.newValue))); } catch (_) {}
      }
      if (event.key === ST_INT_KEY && event.newValue) {
        try { updateInterestBadge(JSON.parse(event.newValue).total); } catch (_) {}
      }
      if (event.key === 'tpPushEnableMsg' || event.key === 'tpPushEnableInt') {
        const id = event.key === 'tpPushEnableMsg' ? 'tpEnableMsg' : 'tpEnableInt';
        const checkbox = document.getElementById(id);
        if (checkbox) checkbox.checked = event.newValue === 'true';
        const choice = document.getElementById('tpDriftChoice_' + event.key);
        if (choice) choice.textContent = driftPushChoice(event.key);
        paintPollingHealth();
      }
      if (event.key?.startsWith('tpPollHealthV1_') || event.key?.startsWith(OUTBOX_PREFIX)) paintPollingHealth();
    });
  }
  function odataQuote(value) {
    return String(value).replace(/'/g, "''");
  }

  function spListBaseUrl() {
    return TP_MAIL_PUSH.spSite.replace(/\/$/, '')
      + "/_api/web/lists/getbytitle('" + odataQuote(TP_MAIL_PUSH.listTitle) + "')";
  }

  // The local switch is shared by the reader and the delivery queue. A failed
  // save must not silently revert to an older choice in either store.
  const MAIL_PREFERENCE_PENDING = 'tpMailPreferencePendingV1';
  let mailWriteFailed = false, mailRetryChoice = false;
  // A full local store may reject even the first write. Mirror only that
  // failure in userscript storage so a different tab also pauses the queue.
  function mailBackupMarker() {
    const marker = GM_getValue(MAIL_PREFERENCE_PENDING, '');
    if (marker === '' || marker === undefined) return '';
    return typeof marker === 'string' && /:(on|off)$/.test(marker) ? marker : 'invalid';
  }
  // null pauses both the reader and the outbox until the choice is confirmed.
  // A single, valid copy is supported for older browser profiles.
  function readMailChoice(expectedEpoch) {
    try {
      if (mailWriteFailed || localStorage.getItem(MAIL_PREFERENCE_PENDING) !== null || mailBackupMarker()) return null;
      const local = localStorage.getItem(TP_MAIL_PUSH.key);
      const mirror = GM_getValue(TP_MAIL_PUSH.key, undefined);
      if (mirror !== undefined && typeof mirror !== 'boolean') return null;
      if (local !== null && local !== 'true' && local !== 'false') return null;
      const enabled = local === null ? mirror === true : local === 'true';
      if (mirror !== undefined && mirror !== enabled) return null;
      const raw = localStorage.getItem(MAIL_STATUS_KEY);
      const state = raw === null ? {writtenAt:0} : JSON.parse(raw);
      const epoch = state?.writtenAt;
      if (!Number.isSafeInteger(epoch) || epoch < 0 || epoch > now() ||
          (expectedEpoch !== undefined && epoch !== expectedEpoch)) return null;
      if (state.statusText === (enabled ? 'fra' : 'til') || (!enabled && state.confirmed === true)) return null;
      if (Object.hasOwn(state,'choiceId') && (typeof state.choiceId !== 'string' ||
          !state.choiceId.endsWith(enabled ? ':on' : ':off'))) return null;
      return enabled;
    }
    catch (_) { return null; }
  }
  function mailPreferenceBlocked() {
    return readMailChoice() === null;
  }

  function storeMailChoice(enabled) {
    const key = TP_MAIL_PUSH.key;
    localStorage.setItem(key, String(enabled));
    if (localStorage.getItem(key) !== String(enabled)) throw new Error('TP_MAIL_STORAGE');
    GM_setValue(key,enabled);
    if (GM_getValue(key,null) !== enabled) throw new Error('TP_MAIL_STORAGE');
  }

  function getLocalMailPushEnabled() {
    return readMailChoice() === true;
  }

  // The main panel shows the personal choice. Keep individual read results in Drift.
  // Do not touch storage on every repaint of the common health indicator.
  let mailPanelAction = '', mailPanelCheckedAt = 0, mailLastReadOrEnable = 0;
  const mailStoppedAction = 'Mailoversigten kunne ikke læses i fem minutter. Tjek Drift.';
  function criticalMailIssue() {
    const time = now();
    if (mailLastReadOrEnable && observedInDrift(driftWatchStarted,time) &&
        time - Math.max(mailLastReadOrEnable,driftWatchStarted) >= DRIFT_OUTAGE_MS && !mailPanelAction) return mailStoppedAction;
    if (mailPanelCheckedAt) {
      const age = time - mailPanelCheckedAt;
      if (age < 0 || (age > TP_MAIL_PUSH.pollMs * 3 && !observedInDrift(mailPanelCheckedAt,time))) return '';
    }
    return mailPanelAction;
  }

  function recentMailFailure(state, current, observed = false) {
    return state?.confirmed === false && ['login', 'failed', 'delayed'].includes(state.issue) &&
      Number.isSafeInteger(state.checkedAt) && state.checkedAt > 0 && state.checkedAt <= current &&
      (current - state.checkedAt <= TP_MAIL_PUSH.pollMs * 3 || (observed && observedInDrift(state.checkedAt,current)));
  }

  function mailFailureStart(state, current, observed = false) {
    if (!recentMailFailure(state, current, observed)) return 0;
    const start = state.failureSince;
    return Number.isSafeInteger(start) && start > 0 && start <= state.checkedAt &&
      start >= state.writtenAt ? start : 0;
  }

  function paintMailPushUI(choice, state, missingKey = false) {
    const checkbox = document.getElementById('tpEnableMail');
    const status = document.getElementById('tpMailStatus');
    const blocked = choice === null;
    const current = now();
    const previousAction = criticalMailIssue();
    const since = mailFailureStart(state, current, true);
    if (!choice || missingKey) mailLastReadOrEnable = 0;
    else {
      if (!mailLastReadOrEnable || current < mailLastReadOrEnable) mailLastReadOrEnable = current;
      if (Number.isSafeInteger(state?.writtenAt) && state.writtenAt <= current) mailLastReadOrEnable = Math.max(mailLastReadOrEnable,state.writtenAt);
      if (state?.confirmed === true && !state.issue && Number.isSafeInteger(state.checkedAt) && state.checkedAt <= current)
        mailLastReadOrEnable = Math.max(mailLastReadOrEnable,state.checkedAt);
    }
    let enabled = choice, text = enabled ? 'til' : 'fra', action = '', showLogin = false;
    if (blocked) {
      // The next deliberate click retries exactly the failed choice.
      let retry = mailWriteFailed && mailRetryChoice;
      try {
        const pending = localStorage.getItem(MAIL_PREFERENCE_PENDING) || mailBackupMarker();
        if (pending) retry = pending.endsWith(':on');
      } catch (_) {}
      enabled = !retry;
      text = 'ikke gemt';
      action = 'Mail er sat på pause. Prøv at gemme dit valg igen.';
    } else if (enabled && missingKey) {
      text = 'mangler nøgle';
      action = missingPushKeyAction;
    } else if (enabled && recentMailFailure(state, current, true) && state.issue === 'login') {
      text = 'fejl';
      action = 'Log ind på SharePoint.';
      showLogin = true;
    } else if (enabled && since && state.checkedAt - since >= DRIFT_OUTAGE_MS) {
      // Only a new failed read can cross the threshold. A sleeping tab cannot.
      text = 'Tjek Drift';
      action = mailStoppedAction;
    }
    if (checkbox) checkbox.indeterminate = blocked;
    const loginLink = document.getElementById('tpMailLoginLink');
    if (checkbox && typeof enabled === 'boolean') checkbox.checked = enabled;
    if (status) {
      if (status.textContent !== text) status.textContent = text;
      status.style.color = action ? '#a33' : '#505f75';
      status.title = action || 'Dit valg af mailnotifikationer. Se kontrolstatus i Drift.';
    }
    if (loginLink) loginLink.style.display = showLogin ? 'inline' : 'none';
    const changed = mailPanelAction !== action || previousAction !== criticalMailIssue();
    mailPanelAction = action;
    mailPanelCheckedAt = action && !blocked && !missingKey ? state.checkedAt : 0;
    if (status && changed) paintPollingHealth();
    const drift = document.querySelector('dialog[open] .tpDriftChannel#tpDriftMail');
    if (drift) paintDriftMail(drift);
  }

  function paintSharedMailStatus() {
    const choice = readMailChoice();
    const state = loadJson(MAIL_STATUS_KEY, {}) || {};
    paintMailPushUI(choice, state, choice === true && !getUserKey());
  }

  function publishMailStatus(enabled, error = null, written = false) {
    const previous = loadJson(MAIL_STATUS_KEY, {}) || {};
    const issue = !error ? '' : isIncomingCallLoginError(error) ? 'login' : temporaryReadError(error) ? 'delayed' : 'failed';
    const checkedAt = now();
    const state = {
      issue, confirmed:enabled && !written && !issue,
      statusText: issue === 'delayed' ? 'forsinket' : issue ? 'fejl' : enabled ? 'til' : 'fra',
      color: issue === 'delayed' ? '#915600' : issue ? '#a33' : enabled ? '#0a7a35' : '#a33',
      showLogin: issue === 'login', checkedAt,
      ...(issue ? {failureSince:mailFailureStart(previous, checkedAt) || checkedAt} : {}),
      writtenAt: written ? checkedAt : previous.writtenAt || 0,
      ...(written ? {choiceId:written} : {})
    };
    saveJson(MAIL_STATUS_KEY, state);
    // A choice is repainted only after the pending marker has been settled.
    if (!written) paintMailPushUI(readMailChoice(), state);
  }

  async function getSharePointDigest() {
    const time = Date.now();
    if (tpSpDigestCache.value && tpSpDigestCache.expires > time) return tpSpDigestCache.value;
    const response = await gmRequest({
      method: 'POST',
      url: TP_MAIL_PUSH.spSite.replace(/\/$/, '') + '/_api/contextinfo',
      headers: { 'Accept': 'application/json;odata=verbose' }
    });
    const json = JSON.parse(response.responseText || '{}');
    const info = json?.d?.GetContextWebInformation || json?.GetContextWebInformation || json;
    const digest = info.FormDigestValue;
    const timeoutSeconds = Number(info.FormDigestTimeoutSeconds || 1500);
    if (!digest) throw new Error('SharePoint digest mangler');
    tpSpDigestCache = {
      value: digest,
      expires: time + Math.max(60, timeoutSeconds - 60) * 1000
    };
    return digest;
  }

  function validMailId(id) {
    return typeof id === 'string' && id.length <= 2048 && !!id.trim();
  }

  function parseMailFeed(data) {
    const events = JSON.parse(data);
    if (!Array.isArray(events) || events.length > 50) throw new Error('Ukendt mailoversigt');
    const unique = new Map();
    for (const event of events) {
      if (!event || !validMailId(event.id)
          || typeof event.from !== 'string' || event.from.length > 256
          || typeof event.subject !== 'string' || event.subject.length > 200
          || typeof event.receivedAt !== 'string' || !Number.isFinite(Date.parse(event.receivedAt))
          || Date.parse(event.receivedAt) > now()+60000) {
        throw new Error('Ukendt format på mailhændelse');
      }
      const prior = unique.get(event.id);
      if (prior && (prior.subject !== event.subject || prior.from !== event.from ||
          prior.receivedAt !== event.receivedAt)) throw new Error('Modstridende mailhændelser');
      unique.set(event.id, { id: event.id, from: event.from, subject: event.subject,
        receivedAt: event.receivedAt });
    }
    return [...unique.values()];
  }

  // The settings filter must identify at most one row. A complete empty
  // result is distinct from an unverified response when clearing an old key.
  function readSettingsRows(response, url, title) {
    const json = requireCompleteSharePointRead(response, url);
    const rows = json.value ?? json.d?.results;
    if (!Array.isArray(rows) || rows.length > 1 || rows.some(row => row?.Title !== title) ||
        [json,json.d].some(page => page && (
          ['@odata.nextLink','odata.nextLink','__next'].some(key => Object.hasOwn(page,key)) ||
          ['@odata.count','odata.count','__count'].some(key => Object.hasOwn(page,key) &&
            ![rows.length,String(rows.length)].includes(page[key]))))) {
      throw new Error('TP_SETTINGS_INCOMPLETE');
    }
    return rows;
  }

  async function getMailPushSetting(checkId = diagnostics.nextCheck(), manual = false) {
    const filter = encodeURIComponent("Title eq '" + odataQuote(TP_MAIL_PUSH.itemTitle) + "'");
    const url = spListBaseUrl() + '/items?$select=Id,Title,Enabled,SetupData&$filter=' + filter + '&$top=2';
    const response = await gmRequest({
      url, spAuto:true, spManual:manual, trace:{step:'mail',checkId},
      headers: { 'Accept': 'application/json;odata=nometadata' }
    });
    const rows = readSettingsRows(response,url,TP_MAIL_PUSH.itemTitle);
    if (rows.length !== 1 || rows[0].Enabled !== true || typeof rows[0].SetupData !== 'string') {
      throw new Error('Individuel mailoversigt er ikke klar');
    }
    return { events: parseMailFeed(rows[0].SetupData) };
  }

  function setMailPushSetting(enabled) {
    // This preference never changes the shared mail flow or another colleague's setting.
    cancelPendingMailRead();
    tpMailRefreshGeneration += 1;
    const marker = TAB_ID + ':' + tpMailRefreshGeneration + (enabled ? ':on' : ':off');
    mailRetryChoice = !!enabled;
    let guarded = false;
    try {
      localStorage.setItem(MAIL_PREFERENCE_PENDING,marker);
      if (localStorage.getItem(MAIL_PREFERENCE_PENDING) !== marker) throw new Error('TP_MAIL_STORAGE');
      guarded = true;
      const backup = mailBackupMarker();
      storeMailChoice(!!enabled);
      localStorage.removeItem(MAIL_FEED_STATE_KEY);
      if (localStorage.getItem(MAIL_FEED_STATE_KEY) !== null ||
          localStorage.getItem(MAIL_PREFERENCE_PENDING) !== marker) throw new Error('TP_MAIL_STORAGE');
      publishMailStatus(enabled, null, marker);
      const state = loadJson(MAIL_STATUS_KEY,null);
      if (state?.choiceId !== marker || !state.writtenAt || state.statusText !== (enabled ? 'til' : 'fra') ||
          localStorage.getItem(MAIL_PREFERENCE_PENDING) !== marker) throw new Error('TP_MAIL_STORAGE');
      if (backup !== mailBackupMarker()) throw new Error('TP_MAIL_STORAGE');
      if (backup) {
        GM_setValue(MAIL_PREFERENCE_PENDING, '');
        if (mailBackupMarker()) throw new Error('TP_MAIL_STORAGE');
      }
      localStorage.removeItem(MAIL_PREFERENCE_PENDING);
      mailWriteFailed = false;
      if (mailPreferenceBlocked()) throw new Error('TP_MAIL_STORAGE');
      paintSharedMailStatus();
      return true;
    } catch (_) {
      mailWriteFailed = true;
      if (!guarded) {
        try { GM_setValue(MAIL_PREFERENCE_PENDING, marker); } catch (_) {}
      }
      diagnostics.record('mail','error',{outcome:'failed'},true);
      paintSharedMailStatus();
      return false;
    }
  }

  function currentMailFeed(recipient, epoch) {
    return !!recipient && recipient === pushRecipientId() && readMailChoice(epoch) === true;
  }

  function processMailFeed(events, recipient, epoch, current = () => currentMailFeed(recipient,epoch)) {
    const previous = loadJson(MAIL_FEED_STATE_KEY, {}) || {};
    const ids = previous.ids;
    const baseline = previous.recipient !== recipient || previous.epoch !== epoch
      || !Number.isSafeInteger(previous.checkedAt) || previous.checkedAt <= 0 ||
      previous.checkedAt > now() || now() - previous.checkedAt > MAIL_MAX_AGE_MS ||
      !Array.isArray(ids) || ids.length > 256 || !ids.every(validMailId) || new Set(ids).size !== ids.length;
    const seen = new Set(baseline ? [] : ids);
    for (const event of events) {
      const age = now() - Date.parse(event.receivedAt);
      if (!baseline && !seen.has(event.id) && age >= -60000 && age <= MAIL_MAX_AGE_MS) {
        if (!current()) return false;
        enqueueNotification('mail', TP_MAIL_PUSH.key, {
          title: 'Ny mail til mail@ajourcare.dk',
          body: 'Fra: ' + event.from + '\nEmne: ' + event.subject
        }, [recipient + ':' + event.id], [], recipient, epoch);
      }
      seen.add(event.id);
    }
    // Keep only identifiers, not sender names, subjects or message bodies.
    if (!current()) return false;
    localStorage.setItem(MAIL_FEED_STATE_KEY, JSON.stringify({
      recipient, epoch, checkedAt: now(), ids: [...seen].slice(-256)
    }));
    return true;
  }

  // A new recipient needs an immediate silent baseline. A warm feed can give
  // the phone a head start, but never wait indefinitely for a slow queue.
  let pendingMailRead = null;
  function cancelPendingMailRead() {
    if (!pendingMailRead) return;
    clearTimeout(pendingMailRead.timer);
    pendingMailRead = null;
  }
  function mailDelayCurrent(job) {
    return isCurrentLeadership(job.leadership) && job.recipient===pushRecipientId() &&
      job.epoch===(loadJson(MAIL_STATUS_KEY,{}).writtenAt || 0);
  }
  function releaseMailRead(job,reason) {
    if (pendingMailRead !== job) return;
    cancelPendingMailRead();
    runtimeGuard.run('mail',()=>{
      if (!mailDelayCurrent(job)) return;
      const elapsed = now() - job.start;
      if (elapsed>=0 && elapsed<=3600000) diagnostics.mailDelay?.(reason,elapsed);
      if (diagnostics.spWait?.('mail')>0) {
        diagnostics.spSkip?.('mail','retryAfter');
        paintSharedMailStatus();
        return;
      }
      return refreshMailPushSetting(job.manual);
    });
  }
  function flushDueMailRead() {
    // A throttled hidden timer may not run at all before the next heartbeat.
    const job = pendingMailRead;
    if (job && document.hidden && now()-job.start>=1000) releaseMailRead(job,'overdue');
  }
  function phoneQueueReadFinished() {
    // Only the exceptional delay belongs to this queue GET. A normal startup
    // still keeps its original spacing even when the phone answers at once.
    if (pendingMailRead?.queueStart) releaseMailRead(pendingMailRead,'released');
  }
  function scheduleMailRead(reason='routine') {
    if (tpMailRefreshInFlight) { diagnostics.spSkip?.('mail','inflight'); return; }
    if (!getLocalMailPushEnabled()) { paintSharedMailStatus(); return; }
    const leadership = getLeadershipGeneration();
    if (!leadership) { diagnostics.spSkip?.('mail','follower'); paintSharedMailStatus(); return; }
    if (pendingMailRead && !mailDelayCurrent(pendingMailRead)) cancelPendingMailRead();
    if (pendingMailRead) {
      const job = pendingMailRead;
      if (now() >= job.due || (document.hidden && now()-job.checkedAt>=45000)) {
        releaseMailRead(job,['visible','online','resume'].includes(reason)?'resume':'overdue');
      } else diagnostics.spSkip?.('mail','pending');
      return;
    }
    if (diagnostics.spWait?.('mail')>0) {
      diagnostics.spSkip?.('mail','retryAfter');
      paintSharedMailStatus();
      return;
    }
    // A preference changed in another tab is still a manual activation.
    // Keep Retry-After protection, but never switch transport for that read.
    const manual = reason==='setting';
    if (incomingCallPollInFlight) {
      const feed = loadJson(MAIL_FEED_STATE_KEY, null);
      const epoch = loadJson(MAIL_STATUS_KEY, {})?.writtenAt || 0;
      const start = now(), age = start - feed?.checkedAt;
      if (document.hidden && age>=45000) return refreshMailPushSetting(manual);
      // Keep the entire request deadline clear of the silent-baseline threshold.
      if (feed?.checkedAt && age>=0 && age < MAIL_MAX_AGE_MS - FETCH_TIMEOUT_MS - 1000 &&
          feed.epoch === epoch && feed.recipient === pushRecipientId()) {
        const queue = reason==='routine' && !document.hidden && age < MAIL_MAX_AGE_MS - FETCH_TIMEOUT_MS - 3000
          ? getPhoneQueueStartedAt() : 0;
        const queueStart = queue>0 && start-queue>=3000 ? queue : 0;
        // A 7.5 s old queue GET usually reaches its deadline just after the
        // normal 3 s limit. Bridge only that gap for a recently confirmed feed.
        // The 2.5 s phase, stale feeds and non-routine reads keep their timing.
        const remaining = queueStart ? FETCH_TIMEOUT_MS - (start-queueStart) : 0;
        const nearDeadline = age<45000 && remaining>3000 && remaining<=5000 &&
          age < MAIL_MAX_AGE_MS - FETCH_TIMEOUT_MS - 5000;
        const job = pendingMailRead = {start,checkedAt:feed.checkedAt,queueStart,leadership,manual,
          epoch,recipient:feed.recipient,due:start+500,timer:null};
        const began = performance.now();
        function check() {
          if (pendingMailRead !== job) return;
          const elapsed = Math.max(now()-start,performance.now()-began);
          const extend = queueStart && !document.hidden && getPhoneQueueStartedAt()===queueStart;
          // Recheck visibility and the very same GET at the original limit.
          const limit = !extend ? 1000 : nearDeadline && elapsed>=3000 ? 5000 : 3000;
          if (incomingCallPollInFlight && elapsed<limit) {
            job.due = start+limit;
            job.timer = setTimeout(check,limit-elapsed);
          } else releaseMailRead(job,elapsed>limit+1000?'overdue':extend?'limit':'normal');
        }
        job.timer = setTimeout(check,500);
        return;
      }
    }
    return refreshMailPushSetting(manual);
  }

  async function refreshMailPushSetting(manual = false) {
    if (tpMailRefreshInFlight || !document.getElementById('tpEnableMail')) return;
    if (!getLocalMailPushEnabled()) { paintSharedMailStatus(); return; }
    const leadership = getLeadershipGeneration();
    if (!leadership) { paintSharedMailStatus(); return; }
    const generation = tpMailRefreshGeneration;
    const epoch = loadJson(MAIL_STATUS_KEY, {}).writtenAt || 0;
    const recipient = pushRecipientId();
    if (!recipient) {
      paintMailPushUI(true, null, true);
      return;
    }
    const checkId = diagnostics.nextCheck();
    tpMailRefreshInFlight = true;
    try {
      await withCrossTabProcessLock('mail-state', async () => {
        const current = () => isCurrentLeadership(leadership) && generation === tpMailRefreshGeneration
          && currentMailFeed(recipient,epoch);
        if (!current()) return;
        try {
          const setting = await getMailPushSetting(checkId,manual);
          if (!current()) return;
          if (!processMailFeed(setting.events, recipient, epoch, current) || !current()) return;
          publishMailStatus(true);
          diagnostics.spConfirmed?.('mail',checkId);
          diagnostics.record('mail','snapshot',{checkId,outcome:'ok'});
        } catch (error) {
          if (!current()) return;
          diagnostics.record('mail','error',{checkId,outcome:diagnostics.errorKind(error)},true);
          console.warn('[TP][MAIL] Kunne ikke læse mailoversigt');
          publishMailStatus(true, error);
        }
      });
    } catch (error) {
      diagnostics.record('mail','error',{checkId,outcome:diagnostics.errorKind(error)},true);
      paintSharedMailStatus();
    } finally {
      tpMailRefreshInFlight = false;
    }
  }

  function initMailPushControls(root) {
    const checkbox = root.querySelector('#tpEnableMail');
    if (!checkbox) return;
    // Restore an existing private preference only when the local copy is missing.
    try {
      if (!mailPreferenceBlocked() && localStorage.getItem(TP_MAIL_PUSH.key) === null && getLocalMailPushEnabled()) {
        storeMailChoice(true);
      }
    } catch (_) { mailWriteFailed = true; }
    checkbox.title = 'Mailnotifikationer til din Pushover';
    paintSharedMailStatus();
    window.addEventListener('storage', event => {
      if (event.key === MAIL_PREFERENCE_PENDING && event.newValue === null) mailWriteFailed = false;
      if (event.key === TP_MAIL_PUSH.key || event.key === MAIL_PREFERENCE_PENDING) {
        cancelPendingMailRead();
        tpMailRefreshGeneration += 1;
        paintSharedMailStatus();
        void scheduleMailRead('setting');
      } else if (event.key === MAIL_STATUS_KEY) paintSharedMailStatus();
    });
    checkbox.addEventListener('change', () => {
      if (setMailPushSetting(checkbox.checked)) void refreshMailPushSetting(true);
    });
    // startPolling owns automatic startup and repeats, including tab takeover.
  }

  const ipnordicGuideConfigs = new WeakMap();

  function resetIPnordicGuideTest(backdrop) {
    clearTimeout(backdrop._tpHistoryExpiry);
    if (backdrop._tpTestTimer) clearInterval(backdrop._tpTestTimer);
    backdrop._tpTestTimer = null;
    backdrop._tpTestStartedAt = 0;
    backdrop._tpTestStartTick = 0;
    backdrop._tpPreviousTest = null;
    backdrop._tpTestAccount = null;
    const state = backdrop.querySelector('#tpIPnordicTestState');
    state.dataset.state = 'warning';
    state.textContent = 'Ikke testet';
    backdrop.querySelector('#tpIPnordicTestText').textContent = 'Start testen, og få derefter nogen til at ringe ind til dig.';
    backdrop.querySelector('#tpIPnordicStartTest').textContent = 'Start test';
  }

  function invalidateIPnordicGuideAccount() {
    const backdrop = document.getElementById('tpIPnordicGuideBackdrop');
    if (!backdrop?._tpAccount || isIncomingCallAccountCurrent(backdrop._tpAccount)) return;
    const reason = incomingCallUserEmail ? 'TP_CALL_ACCOUNT_CHANGED' : 'SP_LOGIN_REQUIRED';
    showIPnordicGuideProblem(backdrop, new Error(reason));
  }

  function showIPnordicGuideProblem(backdrop, error) {
    if (backdrop._tpTestTimer) diagnostics.record('phone','test',{outcome:'cancelled'},true);
    resetIPnordicGuideTest(backdrop);
    backdrop._tpAccount = null;
    ipnordicGuideConfigs.delete(backdrop);
    backdrop.querySelectorAll('#tpIPnordicCopyUrl,#tpIPnordicCopyDescription,#tpIPnordicStartTest')
      .forEach(button => { button.disabled = true; });
    const state = backdrop.querySelector('#tpIPnordicConnectionState');
    const changed = error?.message === 'TP_CALL_ACCOUNT_CHANGED';
    const login = isIncomingCallLoginError(error);
    state.dataset.state = changed ? 'warning' : 'error';
    const text = backdrop.querySelector('#tpIPnordicConnectionText');
    if (changed) {
      state.textContent = 'Konto ændret';
      text.textContent = 'Kontrollér forbindelsen for den aktuelle Microsoft 365-konto.';
    } else if (login) {
      state.textContent = 'Adgang kræves';
      text.textContent = 'Åbn SharePoint med din egen arbejdskonto, og kontrollér forbindelsen igen.';
    } else {
      state.textContent = 'Forbindelse ikke bekræftet';
      text.textContent = 'Telefonopsætningen kunne ikke hentes fra SharePoint. Prøv igen.';
    }
    backdrop.querySelector('#tpIPnordicGuideLogin').hidden = !login;
    backdrop.querySelector('#tpIPnordicGuideRetry').hidden = false;
  }

  function injectIPnordicGuideStyles() {
    if (document.getElementById('tpIPnordicGuideStyles')) return;
    const style = document.createElement('style');
    style.id = 'tpIPnordicGuideStyles';
    style.textContent = `
      #tpIPnordicGuideBackdrop {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        display: grid;
        place-items: center;
        box-sizing: border-box;
        padding: 12px;
        background: rgba(25, 31, 34, .36);
        font: 12px/16px Arial, sans-serif;
        letter-spacing: 0;
      }
      #tpIPnordicGuideBackdrop[hidden] { display: none; }
      #tpIPnordicGuide {
        box-sizing: border-box;
        width: 430px;
        max-width: calc(100vw - 24px);
        max-height: calc(100vh - 24px);
        overflow: auto;
        border: 1px solid #9fa9ae;
        border-radius: 4px;
        background: #fff;
        color: #252c30;
        box-shadow: 0 10px 28px rgba(27, 35, 39, .28);
      }
      #tpIPnordicGuideHeader {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 12px;
        border-bottom: 1px solid #d6dbdd;
        background: #e9ecee;
      }
      #tpIPnordicGuideHeader strong { font-size: 13px; }
      #tpIPnordicGuideClose {
        margin-left: auto;
        width: 26px;
        height: 26px;
        padding: 0;
        border: 0;
        background: transparent;
        color: #4b555a;
        font: 20px/24px Arial, sans-serif;
        cursor: pointer;
      }
      .tp-ip-step { padding: 11px 12px; border-bottom: 1px solid #dfe3e5; }
      .tp-ip-step:last-of-type { border-bottom: 0; }
      .tp-ip-step-title {
        display: flex;
        align-items: center;
        gap: 7px;
        margin-bottom: 7px;
        font-weight: 600;
      }
      .tp-ip-step-number {
        display: grid;
        place-items: center;
        width: 20px;
        height: 20px;
        border-radius: 50%;
        background: #59666c;
        color: #fff;
        font-size: 11px;
      }
      .tp-ip-state { margin-left: auto; font-size: 11px; font-weight: 600; }
      .tp-ip-state[data-state="success"] { color: #39791f; }
      .tp-ip-state[data-state="warning"] { color: #8a610d; }
      .tp-ip-state[data-state="error"] { color: #9c3131; }
      #tpIPnordicGuideLogin { margin-left: 6px; color: #176b94; }
      .tp-ip-path {
        margin: 0 0 8px;
        color: #4f5b61;
      }
      .tp-ip-settings {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 4px 12px;
        margin: 0 0 9px;
        padding: 7px 8px;
        border: 1px solid #d9dee0;
        background: #f6f7f7;
      }
      .tp-ip-settings span::before { content: '\\2713'; margin-right: 5px; color: #559229; }
      .tp-ip-actions { display: flex; flex-wrap: wrap; gap: 6px; }
      .tp-ip-button {
        min-height: 28px;
        padding: 0 9px;
        border: 1px solid #9da7ac;
        border-radius: 3px;
        background: #fff;
        color: #273036;
        font: 600 11px/26px Arial, sans-serif;
        cursor: pointer;
      }
      .tp-ip-button:hover:not(:disabled),
      .tp-ip-button:focus-visible { border-color: #287ca5; background: #f0f6f8; }
      .tp-ip-button:disabled { color: #7b858a; background: #edf0f1; cursor: wait; }
      #tpIPnordicStartTest:not(:disabled) { border-color: #559a25; background: #69ad2f; color: #fff; }
      #tpIPnordicStartTest:hover:not(:disabled) { background: #589a27; }
      #tpIPnordicTestText { margin: 8px 0 0; color: #59656a; }
      #tpIPnordicGuideFooter {
        display: flex;
        justify-content: flex-end;
        padding: 8px 12px;
        border-top: 1px solid #d6dbdd;
        background: #f2f4f5;
      }
      @media (max-width: 440px) {
        .tp-ip-settings { grid-template-columns: 1fr; }
        .tp-ip-actions { align-items: stretch; flex-direction: column; }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  async function copyIPnordicText(value, button) {
    const text = String(value || '');
    if (!text) throw new Error('Der er intet at kopiere');
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(textarea);
      try {
        textarea.select();
        if (!document.execCommand('copy')) throw new Error('Kopiering blev afvist');
      } finally {
        textarea.value = '';
        textarea.remove();
      }
    }
    const original = button.textContent;
    button.textContent = 'Kopieret';
    setTimeout(() => { if (button.isConnected) button.textContent = original; }, 1400);
  }

  function createIPnordicGuide() {
    let backdrop = document.getElementById('tpIPnordicGuideBackdrop');
    if (backdrop) return backdrop;
    injectIPnordicGuideStyles();
    backdrop = document.createElement('div');
    backdrop.id = 'tpIPnordicGuideBackdrop';
    backdrop.hidden = true;
    backdrop.innerHTML = `
      <section id="tpIPnordicGuide" role="dialog" aria-modal="true" aria-labelledby="tpIPnordicGuideTitle">
        <header id="tpIPnordicGuideHeader">
          <strong id="tpIPnordicGuideTitle">Telefonintegration</strong>
          <button id="tpIPnordicGuideClose" type="button" aria-label="Luk">&times;</button>
        </header>
        <div class="tp-ip-step">
          <div class="tp-ip-step-title">
            <span class="tp-ip-step-number">1</span>
            <span>Forbindelse</span>
            <span id="tpIPnordicConnectionState" class="tp-ip-state" data-state="warning">Kontrollerer…</span>
          </div>
          <span id="tpIPnordicConnectionText">Kontrollerer SharePoint-adgangen.</span>
          <a id="tpIPnordicGuideLogin" href="${TP_MAIL_PUSH.loginUrl}" target="_blank" rel="noopener noreferrer" hidden>Log ind på SharePoint</a>
          <button id="tpIPnordicGuideRetry" class="tp-ip-button" type="button" hidden>Kontrollér forbindelse igen</button>
        </div>
        <div class="tp-ip-step">
          <div class="tp-ip-step-title"><span class="tp-ip-step-number">2</span><span>IPnordic Communicator</span></div>
          <p class="tp-ip-path">Filer &gt; Indstillinger &gt; Programmer &gt; Tilføj</p>
          <div class="tp-ip-settings" aria-label="Indstillinger">
            <span>Kør automatisk</span><span>Indgående</span><span>Opkalds start</span>
            <span>HTTP metoder</span><span>POST</span><span>Delte medarbejdere</span>
          </div>
          <p class="tp-ip-path">Vælg kun medarbejdere, der bruger integrationen. Tilføj også dig selv. Brug ikke Global.</p>
          <div class="tp-ip-actions">
            <button id="tpIPnordicCopyUrl" class="tp-ip-button" type="button" disabled>Kopiér URL</button>
            <button id="tpIPnordicCopyDescription" class="tp-ip-button" type="button" disabled>Kopiér beskrivelse</button>
          </div>
        </div>
        <div class="tp-ip-step">
          <div class="tp-ip-step-title">
            <span class="tp-ip-step-number">3</span>
            <span>Test et opkald</span>
            <span id="tpIPnordicTestState" class="tp-ip-state" data-state="warning">Ikke testet</span>
          </div>
          <button id="tpIPnordicStartTest" class="tp-ip-button" type="button" disabled>Start test</button>
          <p id="tpIPnordicTestText">Start testen, og få derefter nogen til at ringe ind til dig.</p>
        </div>
        <footer id="tpIPnordicGuideFooter">
          <button id="tpIPnordicGuideDone" class="tp-ip-button" type="button">Luk</button>
        </footer>
      </section>
    `;
    backdrop.querySelector('#tpIPnordicGuideHeader').prepend(settingsIcon('phone'));
    document.body.appendChild(backdrop);

    const close = () => {
      backdrop.hidden = true;
      document.getElementById('tpPollingHealth')?.focus({preventScroll:true});
      ipnordicGuideConfigs.delete(backdrop);
      if (backdrop._tpTestTimer) diagnostics.record('phone','test',{outcome:'cancelled'},true);
      resetIPnordicGuideTest(backdrop);
      backdrop._tpOpening = null;
      backdrop._tpAccount = null;
    };
    backdrop.querySelector('#tpIPnordicGuideClose').addEventListener('click', close);
    backdrop.querySelector('#tpIPnordicGuideDone').addEventListener('click', close);
    backdrop.querySelector('#tpIPnordicGuideRetry').addEventListener('click', openIPnordicSetupGuide);
    backdrop.addEventListener('pointerdown', event => { if (event.target === backdrop) close(); });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !backdrop.hidden) close();
    });

    const copyUrlButton = backdrop.querySelector('#tpIPnordicCopyUrl');
    const copyDescriptionButton = backdrop.querySelector('#tpIPnordicCopyDescription');
    copyUrlButton.addEventListener('click', async () => {
      try { await copyIPnordicText(ipnordicGuideConfigs.get(backdrop)?.url, copyUrlButton); }
      catch (_) { showDomToast('URL kunne ikke kopieres.'); }
    });
    copyDescriptionButton.addEventListener('click', async () => {
      try { await copyIPnordicText(ipnordicGuideConfigs.get(backdrop)?.description, copyDescriptionButton); }
      catch (_) { showDomToast('Beskrivelsen kunne ikke kopieres.'); }
    });

    const remainingTestMs = () => TP_IPNORDIC_SETUP.testWaitMs - Math.max(
      now()-backdrop._tpTestStartedAt, performance.now()-backdrop._tpTestStartTick);
    const finishTest = verification => {
      if (backdrop.hidden || !verification || !backdrop._tpTestTimer || remainingTestMs() <= 0
        || !Number.isSafeInteger(verification.verifiedAt) || verification.verifiedAt > now()
        || !Number.isSafeInteger(verification.createdAt) || verification.createdAt <= backdrop._tpTestStartedAt
        || verification.createdAt > verification.verifiedAt
        || typeof verification.eventId !== 'string' || !/^sharepoint:[1-9]\d*$/.test(verification.eventId)
        || verification.eventId === backdrop._tpPreviousTest?.eventId
        || !isIncomingCallAccountCurrent(backdrop._tpTestAccount)
        || normalizeText(verification.email).toLocaleLowerCase('da') !== backdrop._tpTestAccount.email) return false;
      diagnostics.record('phone','test',{outcome:'ok',durationMs:now()-backdrop._tpTestStartedAt},true);
      clearInterval(backdrop._tpTestTimer);
      backdrop._tpTestTimer = null;
      const testButton = backdrop.querySelector('#tpIPnordicStartTest');
      const testState = backdrop.querySelector('#tpIPnordicTestState');
      const testText = backdrop.querySelector('#tpIPnordicTestText');
      testButton.disabled = false;
      testButton.textContent = 'Test igen';
      testState.dataset.state = 'success';
      testState.textContent = 'Klar';
      testText.textContent = 'Opkaldet nåede frem. Telefonintegrationen er klar.';
      return true;
    };
    globalThis.addEventListener(TP_IPNORDIC_SETUP.verificationEvent, event => finishTest(event.detail));
    globalThis.addEventListener('storage', event => {
      if (event.key === TP_IPNORDIC_SETUP.verifiedKey && event.newValue) {
        try { finishTest(JSON.parse(event.newValue)); } catch (_) {}
      }
    });

    backdrop.querySelector('#tpIPnordicStartTest').addEventListener('click', async () => {
      const account = backdrop._tpAccount;
      const opening = backdrop._tpOpening;
      if (!isIncomingCallAccountCurrent(account) || !ipnordicGuideConfigs.has(backdrop)) return;
      const testButton = backdrop.querySelector('#tpIPnordicStartTest');
      const testState = backdrop.querySelector('#tpIPnordicTestState');
      const testText = backdrop.querySelector('#tpIPnordicTestText');
      testButton.disabled = true;
      clearTimeout(backdrop._tpHistoryExpiry);
      testText.textContent = 'Kontrollerer din Microsoft 365-konto…';
      try {
        await getIncomingCallUserEmail(true);
      } catch (error) {
        if (backdrop._tpOpening === opening && backdrop._tpAccount === account) showIPnordicGuideProblem(backdrop, error);
        return;
      }
      if (backdrop._tpOpening !== opening || !isIncomingCallAccountCurrent(account)) return;
      const previous = getIPnordicVerification();
      backdrop._tpPreviousTest = previous?.email === account.email
        ? {verifiedAt:previous.verifiedAt,eventId:previous.eventId} : null;
      backdrop._tpTestStartedAt = now();
      backdrop._tpTestStartTick = performance.now();
      backdrop._tpTestAccount = account;
      diagnostics.record('phone','test',{outcome:'pending'},true);
      testState.dataset.state = 'warning';
      testState.textContent = 'Venter';
      if (backdrop._tpTestTimer) clearInterval(backdrop._tpTestTimer);
      const tick = () => {
        if (!isIncomingCallAccountCurrent(account)) {
          invalidateIPnordicGuideAccount();
          return;
        }
        const verification = getIPnordicVerification();
        if (finishTest(verification)) return;
        const seconds = Math.max(0, Math.ceil(remainingTestMs() / 1000));
        if (seconds <= 0) {
          diagnostics.record('phone','test',{outcome:'timeout',durationMs:now()-backdrop._tpTestStartedAt},true);
          clearInterval(backdrop._tpTestTimer);
          backdrop._tpTestTimer = null;
          backdrop._tpTestStartedAt = 0;
          backdrop._tpTestAccount = null;
          testButton.disabled = false;
          testButton.textContent = 'Prøv igen';
          testState.dataset.state = 'error';
          testState.textContent = 'Intet opkald';
          testText.textContent = 'Kontrollér IPnordic-reglen, og start testen igen.';
          return;
        }
        testText.textContent = 'Venter på et indgående opkald… ' + seconds + ' sek.';
      };
      backdrop._tpTestTimer = setInterval(tick, 1000);
      tick();
    });
    return backdrop;
  }

  async function openIPnordicSetupGuide() {
    const backdrop = createIPnordicGuide();
    const connectionState = backdrop.querySelector('#tpIPnordicConnectionState');
    const connectionText = backdrop.querySelector('#tpIPnordicConnectionText');
    const loginLink = backdrop.querySelector('#tpIPnordicGuideLogin');
    const copyButtons = backdrop.querySelectorAll('#tpIPnordicCopyUrl,#tpIPnordicCopyDescription');
    const testButton = backdrop.querySelector('#tpIPnordicStartTest');
    const testState = backdrop.querySelector('#tpIPnordicTestState');
    const testText = backdrop.querySelector('#tpIPnordicTestText');
    ipnordicGuideConfigs.delete(backdrop);
    resetIPnordicGuideTest(backdrop);
    const opening = {};
    backdrop._tpOpening = opening;
    backdrop._tpAccount = null;
    backdrop.hidden = false;
    backdrop.querySelector('#tpIPnordicGuideClose').focus({preventScroll:true});
    connectionState.dataset.state = 'warning';
    connectionState.textContent = 'Kontrollerer…';
    connectionText.textContent = 'Kontrollerer SharePoint-adgangen.';
    loginLink.hidden = true;
    backdrop.querySelector('#tpIPnordicGuideRetry').hidden = true;
    copyButtons.forEach(button => { button.disabled = true; });
    testButton.disabled = true;

    let account = null;
    try {
      const email = await getIncomingCallUserEmail(true);
      if (backdrop.hidden || backdrop._tpOpening !== opening) return;
      account = getIncomingCallAccount();
      if (email !== account.email || !isIncomingCallAccountCurrent(account)) {
        showIPnordicGuideProblem(backdrop, new Error(account.email ? 'TP_CALL_ACCOUNT_CHANGED' : 'SP_LOGIN_REQUIRED'));
        return;
      }
      backdrop._tpAccount = account;
      const config = await getIPnordicSetupConfig(true);
      if (backdrop.hidden || backdrop._tpOpening !== opening || !isIncomingCallAccountCurrent(account)) return;
      const verification = getIPnordicVerification();
      if (verification?.email === email && verification.verifiedAt <= now()) {
        const health = getPhoneHealth(email);
        const recent = !health.waiting && phoneStatusFresh(verification.verifiedAt) &&
          (!health.checkedAt || phoneStatusFresh(health.checkedAt));
        // Only a call received during an active test earns a green test result.
        testState.dataset.state = 'history';
        testState.textContent = recent ? 'Klar' : 'Tidligere bekræftet';
        if (recent) {
          const last = Math.min(verification.verifiedAt, health.checkedAt || Infinity);
          backdrop._tpHistoryExpiry = setTimeout(() => {
            if (backdrop._tpOpening === opening && testState.dataset.state === 'history') {
              testState.textContent = 'Tidligere bekræftet';
            }
          }, Math.max(1, last + TP_CALL_QUEUE.pollMs * 3 + 1 - now()));
        }
        testText.textContent = 'Senest bekræftet ' + new Date(verification.verifiedAt).toLocaleString('da-DK', {
          dateStyle: 'short', timeStyle: 'short'
        }) + '.';
        testButton.textContent = 'Test igen';
      }
      ipnordicGuideConfigs.set(backdrop, config);
      connectionState.dataset.state = 'success';
      connectionState.textContent = 'Forbundet';
      connectionText.textContent = 'SharePoint er klar for ' + email + '.';
      copyButtons.forEach(button => { button.disabled = false; });
      testButton.disabled = false;
      paintIPnordicSetupStatus('ready');
    } catch (error) {
      if (backdrop.hidden || backdrop._tpOpening !== opening || (account && !isIncomingCallAccountCurrent(account))) return;
      showIPnordicGuideProblem(backdrop, error);
      // A setup-list refusal is local to this guide. A failed account
      // authentication already invalidates the phone session at its source.
    }
  }

  function initIPnordicSetupGuide(root = document) {
    const button = root.querySelector?.('#tpIPnordicSetupBtn') || document.getElementById('tpIPnordicSetupBtn');
    const host = root === document ? document.documentElement : root;
    if (host.dataset.tpPhoneReady === '1') return;
    host.dataset.tpPhoneReady = '1';
    button?.addEventListener('click', openIPnordicSetupGuide);
    globalThis.addEventListener('storage', event => {
      if (event.key === TP_IPNORDIC_SETUP.verifiedKey || event.key === PHONE_HEALTH_KEY || event.key === null) {
        paintIPnordicSetupStatus('storage');
      }
    });
    paintIPnordicSetupStatus('idle');
  }

  const HANDOVER_CARRY_READERS = Object.freeze(['Helle', 'Anne', 'Helene', 'Louise', 'Daniel', 'Lotte']);
  // Site, numeric account and exact title, in reader order. These checksums are
  // identifiers, not credentials. The list still enforces SharePoint permissions.
  const HANDOVER_READER_PINS = Object.freeze([
    'd6bbb4bd54f355cf29336bd140697800dbb6afaf55e0d58ab223a26f04bfd198',
    '2beedc00faccec390d53f615510e6950e3f1cb00d386b4d77f9bd8c4248bf434',
    '094f4beaa8b626f8b573be00d422f0df9c9136b54f11899334241619777efad8',
    '814635bd00a62ae0d99c689020bd6ea5c23c3588dc52359dfd2d17d128bc5f9a',
    'defb6b74c79b50d5c8f3b366cdb9de36b7e3dbd447ecf819cf6d155a5d6ff0ea',
    '64d03d9c3b66c3b8ebf7348897477676f7f1e8893915545825c8c249a265583c'
  ]);

  async function resolveHandoverCarryReader({site,user}, pins=HANDOVER_READER_PINS) {
    const member=user.member;
    if (!member || member.Id!==user.id || member.Title?.trim()!==user.name || member.PrincipalType!==1 ||
      typeof member.LoginName!=='string' || !/^i:0#\.f\|membership\|[^|\s]+@[^|\s]+$/i.test(member.LoginName)
      || /#ext#/i.test(member.LoginName)) return null;
    return resolveHandoverAuthor({site,authorId:user.id,author:user.name},pins);
  }

  // Only for authorship of an existing document. Interactive Set still checks the signed-in member above.
  async function resolveHandoverAuthor({site,authorId,author},pins=HANDOVER_READER_PINS) {
    if (!Number.isSafeInteger(authorId) || authorId<1 || typeof author!=='string' || !author.trim() ||
      typeof site!=='string' || typeof crypto==='undefined' || !crypto.subtle || typeof TextEncoder==='undefined') return null;
    const key=[site.replace(/\/$/,'').toLowerCase(),authorId,author].join('|');
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
    const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    const index=pins.indexOf(hash);
    if (index<0 || index!==pins.lastIndexOf(hash)) return null;
    return HANDOVER_CARRY_READERS[index] || null;
  }
  // All offsets count UTF-16 code units, as in textarea.selectionStart and String.slice.
  let handoverWorkDayFormatter;
  function handoverWorkDate(time) {
    // At 00:xx Copenhagen is still on the previous handover. Calendar statistics stay independent.
    handoverWorkDayFormatter ??= new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Copenhagen'});
    return handoverWorkDayFormatter.format(new Date(time).getTime()-3600000);
  }

  // The validated day lists parents before replies. Propagate completion down
  // the thread without removing anything from the shared day or its archive.
  function handoverMailNotes(notes) {
    const finished=new Set();
    return notes.filter(note=>{
      if (!note.task?.finishedAt && !finished.has(note.replyTo)) return true;
      finished.add(note.id);
      return false;
    });
  }

  // A readback may already include a second writer's changes. Compare the
  // open threads, including replies, with the version used for this mail.
  function handoverMailIsCurrent(day,mail) {
    if (!Array.isArray(day.notes) || !Array.isArray(mail?.noteIds)) return false;
    const active=handoverMailNotes(day.notes);
    const ids=new Set(mail.noteIds), edits=new Map(mail.noteEdits);
    return ids.size===active.length && ids.size===mail.noteIds.length &&
      active.every(note=>ids.has(note.id) && edits.get(note.id)===note.editId);
  }

  // The capacity check and the preview use the same text, UTF-16 offsets and metadata.
  let handoverNoteDate, handoverNoteTime;
  function handoverMailContent(day,counts) {
    handoverNoteDate ??= new Intl.DateTimeFormat('da-DK',{timeZone:'Europe/Copenhagen',day:'numeric',month:'short'});
    handoverNoteTime ??= new Intl.DateTimeFormat('da-DK',{timeZone:'Europe/Copenhagen',hour:'2-digit',minute:'2-digit'});
    const lines = [], bodyFormat = [], bodyMentions = [];
    let nextLineStart = 0;
    function add(text, important = false, format = [], mentions = []) {
      const line = { text, important };
      if (format.length) {
        line.format = format;
        for (const [from,to,mask] of format) bodyFormat.push([nextLineStart+from,nextLineStart+to,mask]);
      }
      if (mentions.length) {
        line.mentions=mentions;
        for (const [from,to,id] of mentions) bodyMentions.push([nextLineStart+from,nextLineStart+to,id]);
      }
      lines.push(line);
      nextLineStart += text.length + 1;
    }
    function addNote(note, carryForward) {
      const ranges = note.format ? handoverFormatRanges(note.text, note.format) : [];
      const links = handoverMentionRanges(note.text,note.mentions);
      // Keep the original delimiter widths for note offsets; the mail joins lines with one LF.
      const parts = note.text.split(/(\r\n|\r|\n)/);
      let start = 0, firstRange = 0, nextLink = 0;
      for (let i=0; i<parts.length; i+=2) {
        const text = parts[i], end = start + text.length;
        const important = !!note.important && !!text, prefix = important ? 'Vigtigt · ' : '';
        const format = [];
        function appendRun(from,to,mask) {
          if (from>=to) return;
          const previous=format.at(-1);
          if (previous && previous[1]===from && previous[2]===mask) previous[1]=to;
          else format.push([from,to,mask]);
        }
        while (firstRange < ranges.length && ranges[firstRange][1] <= start) firstRange++;
        for (let j=firstRange; j<ranges.length && ranges[j][0]<end; j++) {
          const [from,to,mask] = ranges[j];
          const left = Math.max(start,from), right = Math.min(end,to);
          if (left>=right) continue;
          const begin=prefix.length+left-start;
          if (carryForward) appendRun(format.at(-1)?.[1] ?? 0,begin,8);
          appendRun(begin,prefix.length+right-start,carryForward ? mask|8 : mask);
        }
        if (carryForward) appendRun(format.at(-1)?.[1] ?? 0,prefix.length+text.length,8);
        const mentions=[];
        while (nextLink<links.length && links[nextLink][0]<end) {
          const [from,to,id]=links[nextLink++];
          mentions.push([prefix.length+from-start,prefix.length+to-start,id]);
        }
        add(prefix + text, important, format, mentions);
        start = end + (parts[i+1]?.length || 0);
      }
    }
    add('Godmorgen 😊'); add('');
    add('Der er oprettet ' + (counts.created ?? '…') + ' ' + (counts.created === 1 ? 'vagt' : 'vagter')
      + ' og booket ' + (counts.booked ?? '…') + (counts.booked === 1 ? ' vagt' : ' vagter') + ' i dag.');
    // Keep later follow-ups alongside their case, including when another case was opened in between.
    const cases = [], caseByNote = new Map();
    for (const note of handoverMailNotes(day.notes)) {
      let group = caseByNote.get(note.replyTo);
      if (!group) { group = []; cases.push(group); }
      group.push(note);
      caseByNote.set(note.id, group);
    }
    const blocks=[];
    for (const carried of [false,true]) {
      const sorted=cases.filter(([n])=>Boolean(n.carryForward && n.carryFrom && n.carryFrom<day.date)===carried);
      if (!sorted.length) continue;
      if (carried) sorted.sort(([a],[b])=>Number(!!b.important)-Number(!!a.important));
      add('');add(carried?'Videreført':'I dag');
      for (const group of sorted) {
        add('');
        for (const note of group) {
          const start=lines.length, time=new Date(note.createdAt);
          if (note.author && Number.isFinite(+time)) {
            const meta=(note.replyTo?'Opfølgning · ':'')+note.author.replace(/\s+/g,' ')+' · '+
              handoverNoteDate.format(time)+' kl. '+handoverNoteTime.format(time);
            add(meta,false,[[0,meta.length,carried?9:1]]);
          }
          addNote(note,carried);
          blocks.push({id:note.id,root:group[0].id,carried,lines:lines.slice(start)});
        }
      }
    }
    add(''); add('Rigtig god vagt');
    const body = lines.map(line => line.text).join('\n');
    return { subject: 'Overlevering (' + day.date.split('-').reverse().join('.') + ')', body, lines, blocks,
      ...(bodyFormat.length ? {format:bodyFormat} : {}),
      ...(bodyMentions.length ? {mentions:bodyMentions} : {}) };
  }

  function handoverCountLine(text) {
    return /^Der er oprettet (?:\d+|…) vagt(?:er)? og booket (?:\d+|…)(?: vagt(?:er)? i dag)?\.$/.test(text);
  }

  // The rich editor serializes the computed bold/red emphasis and the two
  // counters as well as explicit styles. Profile links are blue and italic.
  function handoverMailDraft(day,counts) {
    const mail=handoverMailContent(day,counts), format=[];
    let offset=0;
    for (const {text,format:ranges=[],mentions=[]} of mail.lines) {
      const important=text.startsWith('Vigtigt · ');
      const counters=!ranges.length && !mentions.length && handoverCountLine(text);
      if (!important && !counters && !mentions.length) {
        for (const [a,b,mask] of ranges) format.push([offset+a,offset+b,mask]);
      } else {
        let run=0,link=0;
        for (let i=0;i<text.length;i++) {
          while (ranges[run]?.[1]<=i) run++;
          while (mentions[link]?.[1]<=i) link++;
          const mask=ranges[run]?.[0]<=i?ranges[run][2]:0;
          let effective=mask;
          if (important) effective=(mask&~4)|33;
          if (mentions[link]?.[0]<=i) effective=(effective&~32)|6;
          if (counters && /\d/.test(text[i])) effective|=1;
          if (!effective) continue;
          const prior=format.at(-1),start=offset+i;
          if (prior && prior[1]===start && prior[2]===effective) prior[1]++;
          else format.push([start,start+1,effective]);
        }
      }
      offset+=text.length+1;
    }
    return {...mail,format};
  }

  function handoverFormatRanges(text, format, maxMask=15) {
    return handoverRanges(text, format, mask=>Number.isSafeInteger(mask) && mask>=1 && mask<=maxMask, true);
  }

  function handoverMentionRanges(text, mentions) {
    return handoverRanges(text, mentions, (id,start,end)=>{
      if (typeof id!=='string' || !/^[1-9]\d{0,11}$/.test(id) || end-start>150) return false;
      const name=text.slice(start,end);
      return name===name.trim() && /\p{L}/u.test(name) && !/[<>\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name);
    }, false);
  }

  // Adjacent runs of identical styling can be folded together. Profile references
  // must retain their individual boundaries even when the profile id is the same.
  function handoverRanges(text, entries, accepts, merge) {
    function invalid() {
      throw Object.assign(new Error('Ugyldig tekstformatering.'), { code: 'HANDOVER_INVALID' });
    }
    function element(array, index) {
      const property = Object.getOwnPropertyDescriptor(array, index);
      if (!property || !Object.hasOwn(property, 'value')) invalid();
      return property.value;
    }
    if (typeof text !== 'string') invalid();
    if (entries === undefined) return [];
    if (!Array.isArray(entries) || entries.length > text.length || Reflect.ownKeys(entries).length !== entries.length + 1) invalid();
    const ranges = [];
    for (let i = 0; i < entries.length; i++) {
      const tuple = element(entries, i);
      if (!Array.isArray(tuple) || tuple.length !== 3 || Reflect.ownKeys(tuple).length !== 4) invalid();
      const start = element(tuple, 0), end = element(tuple, 1), value = element(tuple, 2);
      const previous = ranges[ranges.length - 1];
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= end || end > text.length
        || (previous && start < previous[1]) || !accepts(value,start,end)) invalid();
      // A boundary after the high surrogate would split one character between two HTML nodes.
      if (text.codePointAt(start - 1) > 0xffff || text.codePointAt(end - 1) > 0xffff) invalid();
      if (merge && previous && start === previous[1] && value === previous[2]) previous[1] = end;
      else ranges.push([start, end, value]);
    }
    return ranges;
  }

  function createHandoverStore({ site = TP_MAIL_PUSH.spSite, request = gmRequest, digest = getSharePointDigest,
    resolveCarryReader = options => typeof resolveHandoverCarryReader==='function' ? resolveHandoverCarryReader(options) : null,
    resolveAuthor = options => typeof resolveHandoverAuthor==='function' ? resolveHandoverAuthor(options) : null } = {}) {
    const web = site.replace(/\/$/, '') + '/_api/web';
    const list = web + "/lists/getbytitle('TemponizerOverlevering')";
    const accept = 'application/json;odata=verbose';
    const states = ['open', 'outlook', 'sent'];
    const readers = HANDOVER_CARRY_READERS;
    // The historical index contains IDs, reader receipts, deadlines and stops, never note or mail text.
    // Each use requires fresh accessible row metadata. Active text always comes from a current read.
    const historyBodyLimit=50, historyHeadLimit=250, historyIndexLimit=1024;
    const carryIndex=new Map();
    let entityType, sparseFilters=true;

    function failure(code) {
      const messages = {
        HANDOVER_INVALID: 'Overleveringens data kunne ikke valideres.',
        HANDOVER_CLOSED: 'Overleveringen er låst for nye notater.',
        HANDOVER_CONFLICT: 'Overleveringen er ændret. Hent den seneste version.',
        HANDOVER_UNCONFIRMED: 'SharePoint kunne ikke bekræfte ændringen.',
        HANDOVER_SETUP: 'SharePoint-listen er ikke klar til sikker skrivning.',
        HANDOVER_FORBIDDEN: 'Kun den medarbejder, der åbnede Outlook-kladden, kan afslutte den.',
        HANDOVER_ACCESS: 'Microsoft 365 afviste adgang til overleveringen.',
        HANDOVER_FULL: 'Notatet fylder mere end den plads, der er tilbage til dagens overlevering.',
        HANDOVER_DATE: 'Handlingen gælder kun dagens overlevering.'
      };
      return Object.assign(new Error(messages[code]), { code });
    }

    function requireValid(condition) {
      if (!condition) throw failure('HANDOVER_INVALID');
    }

    function validDate(value) {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const stamp = Date.parse(value + 'T00:00:00Z');
      return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value;
    }

    function validTime(value) {
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$/.test(value)
        && validDate(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
    }

    function validText(value, maxLength) {
      return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength
        && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value);
    }

    function validId(value) {
      return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(value);
    }

    function positiveId(value) { return Number.isSafeInteger(value) && value > 0; }

    function ownRanges(record, key) {
      const property = Object.getOwnPropertyDescriptor(record, key);
      if (!property) {
        requireValid(!(key in record));
        return undefined;
      }
      requireValid(Object.hasOwn(property, 'value'));
      return property.value;
    }

    const formatOf=(record,text)=>handoverFormatRanges(text,ownRanges(record,'format'));
    const mentionsOf=(record,text)=>handoverMentionRanges(text,ownRanges(record,'mentions'));

    function empty(date) { return { schema: 1, date, state: 'open', notes: [], delivery: null }; }

    function validEdit(note,date) {
      return validId(note.editId) && validTime(note.editedAt) && validDate(note.editedOn) && note.editedOn<=date;
    }

    function replaceContent(note,edit) {
      const {format,mentions,...prior}=note;
      return {...prior,text:edit.text,editId:edit.editId,editedAt:edit.editedAt,editedOn:edit.editedOn,
        ...(edit.format?.length?{format:edit.format}:{}),...(edit.mentions?.length?{mentions:edit.mentions}:{})};
    }

    const taskActions=['take','release','finish','reopen','remind','cancelReminder'];
    function checkTasks(changes,date) {
      requireValid(Array.isArray(changes));
      const roots=new Set(),versions=new Set();
      for (const entry of changes) {
        requireValid(entry && validId(entry.id) && !roots.has(entry.id));
        const t=entry.task;
        requireValid(t && validId(t.id) && !versions.has(t.id) && taskActions.includes(t.action) && positiveId(t.byId));
        roots.add(entry.id);versions.add(t.id);
        requireValid((t.ownerId===undefined && t.ownerName===undefined) ||
          (positiveId(t.ownerId) && validText(t.ownerName,255)));
        requireValid(t.action==='finish' ? validTime(t.finishedAt) && validText(t.finishedBy,255) &&
          handoverWorkDate(t.finishedAt)===date : t.finishedAt===undefined && t.finishedBy===undefined);
        requireValid((t.remindAt===undefined && t.reminderId===undefined && t.reminderById===undefined) ||
          (!t.finishedAt && validTime(t.remindAt) && validId(t.reminderId) && positiveId(t.reminderById)));
        requireValid(t.holdForReminder===undefined || t.holdForReminder===true);
        if (t.action==='take') requireValid(t.ownerId===t.byId);
        if (t.action==='release') requireValid(t.ownerId===undefined);
        if (t.action==='remind') requireValid(t.reminderId===t.id && t.reminderById===t.byId);
        if (t.action==='cancelReminder') requireValid(t.remindAt===undefined);
      }
    }

    function checked(document, date) {
      requireValid(document && document.schema === 1 && validDate(date) && document.date === date
        && states.includes(document.state) && Array.isArray(document.notes));
      const removals = document.removedNotes;
      if (removals !== undefined) requireValid(Array.isArray(removals));
      const removedIds = new Set();
      for (const removal of removals || []) {
        requireValid(removal && Array.isArray(removal.replies) && positiveId(removal.byId) && validTime(removal.at)
          && (removal.carryStop===undefined || removal.carryStop===true));
        for (const id of [removal.id, ...removal.replies]) {
          requireValid(validId(id) && !removedIds.has(id));
          removedIds.add(id);
        }
      }
      const ids = new Set();
      if (document.taskChanges!==undefined) checkTasks(document.taskChanges,date);
      const seen = document.carryAcknowledgments;
      const extra = document.carryExtra;
      if (extra!==undefined) requireValid(Array.isArray(extra));
      if (seen!==undefined) requireValid(Array.isArray(seen));
      const seenSlots=new Map(), seenAccounts=new Map();
      for (const ledger of [seen,extra]) {
        const batch=new Set();
        for (const ack of ledger || []) {
          requireValid(ack && validId(ack.id) && readers.includes(ack.reader) && positiveId(ack.byId) && validTime(ack.at)
            && (ack.forEdit===undefined || validId(ack.forEdit))
            && (ack.keepUntilRemoved===undefined || ack.keepUntilRemoved===true));
          const slot=ack.id+':'+ack.reader, account=ack.id+':'+ack.byId;
          // A 7.14.44 tab may independently repeat an extra receipt. Only
          // an identical account and reader can be folded across ledgers.
          requireValid(!batch.has(slot) && (!seenSlots.has(slot) || seenSlots.get(slot)===account)
            && (!seenAccounts.has(account) || seenAccounts.get(account)===slot));
          seenSlots.set(slot,account);seenAccounts.set(account,slot);batch.add(slot);
        }
      }
      for (const note of document.notes) {
        requireValid(note && validId(note.id) && !ids.has(note.id) && validText(note.text, 12000)
          && positiveId(note.authorId) && validText(note.author, 255) && validText(note.initials, 12)
          && validTime(note.createdAt) && typeof note.important === 'boolean' && note.task===undefined
          && (note.replyTo === null || ids.has(note.replyTo) || removedIds.has(note.replyTo)));
        requireValid((note.carryForward===undefined || (note.carryForward===true && note.replyTo===null))
          && ((note.editId===undefined && note.editedOn===undefined && note.editedAt===undefined) || validEdit(note,date))
          && (note.keepUntilRemoved===undefined || (note.keepUntilRemoved===true && note.carryForward===true))
          && (note.carryFrom===undefined || (validDate(note.carryFrom) && note.carryFrom<=date))
          && (note.carrySeen===undefined || (note.carryForward && Array.isArray(note.carrySeen)
            && note.carrySeen.every(name=>readers.includes(name)) && new Set(note.carrySeen).size===note.carrySeen.length)));
        formatOf(note, note.text);
        mentionsOf(note, note.text);
        ids.add(note.id);
      }
      // Older clients reconstruct inherited text from the original date on every write.
      // Retain today's explicit deltas even when one of those clients saves a stale copy.
      if (document.carryEdits!==undefined) {
        requireValid(Array.isArray(document.carryEdits));
        const byId=new Map();
        for (const edit of document.carryEdits) {
          requireValid(edit && validId(edit.id) && !byId.has(edit.id) && positiveId(edit.authorId)
            && validEdit(edit,date) && edit.editedOn===date && validText(edit.text,12000));
          formatOf(edit,edit.text);mentionsOf(edit,edit.text);
          byId.set(edit.id,edit);
        }
        document={...document,notes:document.notes.map(n=>{
          const edit=byId.get(n.id);
          if (!edit) return n;
          requireValid(n.authorId===edit.authorId && n.carryFrom && n.carryFrom<date);
          return replaceContent(n,edit);
        })};
      }
      if (document.savedMail!==undefined) {
        const saved=document.savedMail;
        requireValid(saved && validId(saved.id) && validText(saved.body,48000) && validText(saved.subject,255)
          && !/[\r\n]/.test(saved.subject) && positiveId(saved.authorId) && validText(saved.author,255)
          && validTime(saved.savedAt) && Array.isArray(saved.noteIds) && saved.noteIds.every(validId)
          && new Set(saved.noteIds).size===saved.noteIds.length);
        if (saved.noteEdits!==undefined) {
          requireValid(Array.isArray(saved.noteEdits) && saved.noteEdits.every(pair=>Array.isArray(pair)
            && pair.length===2 && saved.noteIds.includes(pair[0]) && validId(pair[1]))
            && new Set(saved.noteEdits.map(pair=>pair[0])).size===saved.noteEdits.length);
        }
        handoverFormatRanges(saved.body,saved.format,63);
        mentionsOf(saved,saved.body);
      }
      const cancellations = document.outlookCancellations;
      if (cancellations !== undefined) requireValid(Array.isArray(cancellations));
      const cancelledIds = new Set();
      for (const entry of cancellations || []) {
        requireValid(entry && validId(entry.id) && !cancelledIds.has(entry.id) && positiveId(entry.byId) && validTime(entry.at));
        cancelledIds.add(entry.id);
      }
      const delivery = document.delivery;
      if (document.state === 'open') {
        requireValid(delivery === null);
      } else {
        requireValid(delivery && validId(delivery.id) && validText(delivery.subject, 255)
          && !/[\r\n]/.test(delivery.subject) && validText(delivery.body, 48000)
          && positiveId(delivery.requestedById) && validText(delivery.requestedBy, 255) && validTime(delivery.requestedAt));
        requireValid(!cancelledIds.has(delivery.id) && delivery.source === 'manual-outlook');
        formatOf(delivery, delivery.body);
        if (document.state === 'sent') requireValid(delivery.receipt === 'manual-outlook' && validTime(delivery.finishedAt));
        else requireValid(delivery.receipt === null && delivery.finishedAt === null);
      }
      // Older open tabs may replay a removed note and even attach a new reply to it.
      // Suppress only the confirmed IDs; keep an unconfirmed reply as its own event.
      if (document.notes.some(note => removedIds.has(note.id) || removedIds.has(note.replyTo))) {
        return { ...document, notes: document.notes.filter(note => !removedIds.has(note.id))
          .map(note => removedIds.has(note.replyTo) ? { ...note, replyTo: null } : note) };
      }
      return document;
    }

    function view(row) {
      const day = row.document;
      const closed = day.state === 'sent';
      const tasks=row.tasks || new Map((day.taskChanges || []).map(({id,task})=>[id,task]));
      const notes=tasks.size ? day.notes.map(n=>!n.replyTo && tasks.has(n.id)?{...n,task:tasks.get(n.id)}:n) : day.notes;
      return { ...day, notes, revision: row.revision ?? row.etag, closed, closedAt: closed ? day.delivery.finishedAt : null,
        closedBy: closed ? day.delivery.requestedBy : null };
    }

    function json(response,exact=false) {
      let payload;
      try { payload=JSON.parse(response.responseText); }
      catch (_) { throw failure('HANDOVER_INVALID'); }
      requireValid(payload && (!exact || (Object.hasOwn(payload,'d') && Object.keys(payload).length===1)));
      return payload.d;
    }

    function accessError(error) {
      return error?.status === 401 || error?.status === 403 || error?.message === 'SP_LOGIN_REQUIRED' ? failure('HANDOVER_ACCESS') : error;
    }

    async function read(url,badge=false,step='handover') {
      const trace=badge?{spStep:'badge',spAuto:true}:{spStep:step};
      try { return await request({ url, ...trace, headers: { Accept: accept, 'Cache-Control': 'no-cache', Pragma: 'no-cache' } }); }
      catch (error) { throw accessError(error); }
    }

    async function identity(badge=false) {
      const response = await read(web + '/currentuser?$select=Id,Title,PrincipalType,LoginName',badge,'handoverAccount');
      const user = json(response);
      const serverDate = /^Date:[ \t]*([^\r\n]+)/im.exec(response.responseHeaders || '');
      requireValid(user && positiveId(user.Id) && validText(user.Title, 255)
        && serverDate && Number.isFinite(Date.parse(serverDate[1])));
      const name = user.Title.trim();
      const words = name.split(/\s+/);
      const initials = Array.from(words[0])[0] + (words.length > 1 ? Array.from(words[words.length - 1])[0] : '');
      return { member:user, id: user.Id, name, initials: initials.toLocaleUpperCase('da-DK'), time: new Date(serverDate[1]).toISOString() };
    }

    async function ensureSchema() {
      if (entityType) return;
      const [title, note, metadata] = await Promise.all([
        read(list + "/fields/getbyinternalnameortitle('Title')?$select=EnforceUniqueValues,Indexed"),
        read(list + "/fields/getbyinternalnameortitle('Notat')?$select=TypeAsString,RichText,AppendOnly"),
        read(list + '?$select=ListItemEntityTypeFullName')
      ]);
      const field = json(title), multiline = json(note), type = json(metadata)?.ListItemEntityTypeFullName;
      if (field?.EnforceUniqueValues !== true || field.Indexed !== true || multiline?.TypeAsString !== 'Note'
        || multiline.RichText !== false || multiline.AppendOnly !== false
        || typeof type !== 'string' || !/^SP\.Data\.[A-Za-z0-9_]+$/.test(type)) throw failure('HANDOVER_SETUP');
      entityType = type;
    }

    async function query(filter, count, {metadataOnly=false,progress=null,badge=false,exact=false}={}) {
      const params = '/items?$select=Id,Title'+(metadataOnly?'':',Notat')+'&$orderby=Title%20desc&$top=' + count
        + (filter ? '&$filter=' + encodeURIComponent(filter) : '');
      const response=await read(list + params,badge);
      requireValid(exact ? response.status===200 : response.status!==206);
      const page=json(response,exact);
      requireValid(page && Array.isArray(page.results) && page.results.length<=count);
      if (exact) {
        // A disjunction over unique row IDs cannot legitimately continue, even at $top.
        requireValid(page.results.length===count &&
          ['value','__next','odata.nextLink','@odata.nextLink'].every(key=>!Object.hasOwn(page,key)) &&
          ['__count','odata.count','@odata.count'].every(key=>!Object.hasOwn(page,key) ||
            page[key]===count || page[key]===String(count)));
      } else if (progress) {
        const size=page.results.length;
        const total=page.__count===undefined?size:Number(page.__count);
        requireValid((page.__count===undefined || /^\d+$/.test(String(page.__count))) &&
          Number.isSafeInteger(total) && total>=size);
        progress.remaining=Math.max(0,progress.remaining-size,total-size,page.__next?1:0);
        requireValid(!progress.remaining || size>=historyBodyLimit);
      } else requireValid(!page.__next || page.results.length===count);
      return page.results.map(item => {
        const etag = item?.__metadata?.etag;
        requireValid(item && positiveId(item.Id) && validDate(item.Title) && typeof etag === 'string' && /^(?:W\/)?"[^"\r\n]+"$/.test(etag));
        if (metadataOnly) return {id:item.Id,date:item.Title,etag};
        requireValid(typeof item.Notat === 'string');
        let value;
        try { value = JSON.parse(item.Notat); } catch (_) { throw failure('HANDOVER_INVALID'); }
        return { id: item.Id, etag, document: checked(value, item.Title) };
      });
    }

    async function rawDay(date,badge=false) {
      requireValid(validDate(date));
      const rows = await query("Title eq '" + date + "'", 2, {badge});
      requireValid(rows.length <= 1 && (!rows[0] || rows[0].document.date === date));
      return rows[0] || { id: null, etag: null, document: empty(date) };
    }

    // Copies saved with later daily rows are snapshots. Only an entry's own working date
    // can introduce it into the history again. This also preserves already sent mail.
    // A completed five-person thread from an earlier release stays retired.
    // New fifth receipts always use carryExtra, even when Lotte votes last.
    // Do not reopen old five/six-reader completions. A new normal carry, or
    // a new receipt on a still active older one, opts into manual removal.
    function complete(note,series) {
      if (!note.important && (note.keepUntilRemoved || (series && [...series.values()].some(a=>a.keepUntilRemoved)))) return false;
      return series?.size===readers.length || (series?.size===5 && [...series.values()].every(a=>!a.extra && !a.six));
    }
    // Older versions retired important threads at six even with a deadline.
    // Protect new reminders without resurfacing a historical, already retired thread.
    function holdsReminder(task) {
      return task?.holdForReminder===true && !!task.remindAt;
    }
    function receipts(day) {
      return [...(day.carryExtra||[]).map(a=>({...a,extra:true})),...(day.carryAcknowledgments||[])];
    }

    function carryChanges(day) {
      const members=new Set(), notes=[];
      for (const note of day.notes) {
        if (!note.carryForward && !members.has(note.replyTo)) continue;
        members.add(note.id);
        if (!note.carryFrom || note.carryFrom===day.date || note.editedOn===day.date)
          notes.push({...note,carryFrom:note.carryFrom||day.date});
      }
      const tasks=(day.taskChanges||[]).filter(t=>members.has(t.id));
      return {notes,tasks,removed:day.removedNotes || [],seen:receipts(day)};
    }

    function indexCarryRow(head,change) {
      const entries={
        notes:change.notes.map(({id,authorId,replyTo,carryForward,carryFrom,important,keepUntilRemoved,editedOn,editId})=>
          ({id,authorId,replyTo,carryForward,carryFrom,important,keepUntilRemoved,editedOn,editId})),
        removed:change.removed.map(({id,replies,carryStop})=>({id,replies,carryStop})),
        tasks:change.tasks.map(({id,task})=>({id,finished:!!task.finishedAt,remindAt:task.remindAt,held:holdsReminder(task)})),
        seen:change.seen.map(({id,reader,byId,extra,six,keepUntilRemoved,forEdit})=>({id,reader,byId,extra,six,keepUntilRemoved,forEdit}))
      };
      carryIndex.delete(head.id);
      if (carryIndex.size>=historyIndexLimit) {
        // A newly created working day should displace an old one, not yesterday.
        let oldest;
        for (const item of carryIndex.values()) if (!oldest || item.date<oldest.date) oldest=item;
        carryIndex.delete(oldest.id);
      }
      carryIndex.set(head.id,{...head,expires:Date.now()+30*60*1000,entries});
    }

    // Check access and revisions on every scan. Only the small metadata rows are read
    // in larger pages. Keep the existing 50-row limit on full documents.
    async function readCarryPage({before,offset,remaining:promised},history,badge) {
      const filter="Title lt '"+before+"'";
      attempts: for (let attempt=0;attempt<2;attempt++) {
        const progress={remaining:promised};
        const heads=await query(filter,historyHeadLimit,{metadataOnly:true,progress,badge});
        const ids=new Set();
        let last=before;
        for (const h of heads) {
          requireValid(h.date<last && !ids.has(h.id));
          ids.add(h.id);last=h.date;
        }
        const changes=[];
        for (let start=0;start<heads.length;start+=historyBodyLimit) {
          const block=heads.slice(start,start+historyBodyLimit);
          const cached=new Map(),remaining=[];
          for (const head of block) {
            const item=carryIndex.get(head.id);
            if (item?.date===head.date && item.etag===head.etag && item.expires>Date.now()) cached.set(head.id,item.entries);
            else remaining.push(head);
          }
          if (remaining.length) {
            const sparse=remaining.length<=3 && remaining.length<block.length;
            const expected=sparse?remaining:block;
            const upper=start?heads[start-1].date:before;
            const page=sparse?await Promise.all(remaining.map(h=>rawDay(h.date,badge)))
              :await query("Title lt '"+upper+"'",heads.length>=historyBodyLimit?block.length:historyBodyLimit,{badge});
            if (page.length!==expected.length || page.some((item,i)=>item.id!==expected[i].id ||
              item.etag!==expected[i].etag || item.document.date!==expected[i].date)) continue attempts;
            for (const [i,row] of page.entries()) {
              const change=carryChanges(row.document);
              // A long scan must not evict its own beginning. Older rows still
              // participate in this read, with no text retained in the index.
              const position=offset+start+(sparse?block.indexOf(expected[i]):i);
              if (position<historyIndexLimit) indexCarryRow(expected[i],change);
              cached.set(row.id,change);
            }
          }
          for (const [i,{id,date,etag}] of block.entries()) {
            const change=cached.get(id);
            if (change.notes.length || change.removed.length || change.seen.length || change.tasks.length) {
              const upper=(start+i)?heads[start+i-1].date:before;
              changes.push({...change,id,date,etag,upper});
            }
          }
        }
        // A server-side cap can be smaller than the requested 250, even
        // without a continuation link. Retain the original 50-row end check.
        history.push(...changes);
        return {before:heads.length>=historyBodyLimit?last:null,offset:offset+heads.length,remaining:progress.remaining};
      }
      throw failure('HANDOVER_CONFLICT');
    }

    function activeBatches(sources) {
      const batches=[];
      for (const source of sources) {
        const batch=batches[batches.length-1];
        if (batch && batch.length<8 && (sparseFilters || batch[batch.length-1].date===source.upper)) batch.push(source);
        else batches.push([source]);
      }
      return batches;
    }

    async function readActiveBatch(batch,badge) {
      let rows;
      if (batch.length===1) rows=[await rawDay(batch[0].date,badge)];
      else if (batch.every((h,i)=>!i || batch[i-1].date===h.upper)) {
        rows=await query("Title lt '"+batch[0].upper+"'",batch.length,{badge});
      } else {
        // Only positive integer IDs from freshly verified metadata enter the filter.
        const filter=batch.map(h=>'Id eq '+h.id).join(' or ');
        try { rows=await query(filter,batch.length,{badge,exact:true}); }
        catch (error) {
          // A rejected filter is retried using the original reads for this store.
          // Never retry on denied access, throttling, timeout or a malformed page.
          if (error?.status!==400 && error?.status!==414) throw error;
          sparseFilters=false;
          return null;
        }
      }
      if (rows.length!==batch.length || rows.some((row,j)=>row.id!==batch[j].id ||
        row.etag!==batch[j].etag || row.document.date!==batch[j].date)) throw failure('HANDOVER_CONFLICT');
      return rows;
    }

    async function readActiveText(active,history,taskSources,tasks,badge=false) {
      const dates=new Set();
      for (const note of active.values()) if (note.text===undefined) dates.add(note.editedOn||note.carryFrom);
      for (const [id,date] of taskSources) if (active.has(id) && !tasks.has(id)) dates.add(date);
      // Restore descending Title order across independently verified metadata pages.
      const sources=[];
      for (let i=history.length-1;i>=0;i--) {
        const source=history[i];
        if (dates.has(source.date)) sources.push(source);
      }
      requireValid(new Set(sources.map(h=>h.id)).size===sources.length);
      let batches=activeBatches(sources);
      while (batches.length) {
        const wave=batches.splice(0,4);
        const pages=await Promise.all(wave.map(batch=>readActiveBatch(batch,badge)));
        const rejected=[];
        for (const [j,rows] of pages.entries()) {
          if (!rows) {rejected.push(...wave[j]);continue;}
          for (const row of rows) {
            const date=row.document.date;
            for (const {id,task} of row.document.taskChanges || []) {
              if (taskSources.get(id)===date && active.has(id)) tasks.set(id,task);
            }
            for (const note of carryChanges(row.document).notes) {
              const entry=active.get(note.id);
              if ((entry?.editedOn||entry?.carryFrom)===date && entry.text===undefined) active.set(note.id,note);
            }
          }
        }
        // Reschedule only rejected and pending groups, still at most four requests at a time.
        if (rejected.length) batches=activeBatches(rejected.concat(batches.flat()));
      }
      for (const note of active.values()) requireValid(typeof note.text==='string');
      for (const id of taskSources.keys()) if (active.has(id)) requireValid(tasks.has(id));
    }

    function recordSeen(slots,ledger,required) {
      for (const ack of ledger) {
        if (ack.forEdit!==required.get(ack.id)) continue;
        if (!slots.has(ack.id)) slots.set(ack.id,new Map());
        const series=slots.get(ack.id);
        if (series.has(ack.reader)) requireValid(series.get(ack.reader).byId===ack.byId);
        else {
          requireValid(!Array.from(series.values()).some(existing=>existing.byId===ack.byId));
          series.set(ack.reader,ack);
        }
      }
    }

    // Older notes can be credited only with an exact pinned match, without
    // fabricating a click, replacing an existing receipt or writing on read.
    async function creditAuthors(notes,slots) {
      const verified=new Map();
      for (const n of notes) {
        if (!n.carryForward || !n.author) continue;
        const series=slots.get(n.id) || new Map();
        if ([...series.values()].some(a=>a.byId===n.authorId)) continue;
        const key=JSON.stringify([n.authorId,n.author]);
        if (!verified.has(key)) verified.set(key,await resolveAuthor({site,author:n.author,authorId:n.authorId}));
        const reader=verified.get(key);
        if (!readers.includes(reader) || series.has(reader)) continue;
        series.set(reader,{byId:n.authorId,reader,six:true,keepUntilRemoved:!n.important});
        slots.set(n.id,series);
      }
    }

    // Basic activity only needs native roots. Shared reminder callers also
    // project active inherited deadlines, only when today's version changes.
    async function getNoteActivity(date,userId,previousToken=null,includeReminders=false) {
      requireValid(validDate(date) && positiveId(userId));
      const version=row=>JSON.stringify([date,userId,row?.id ?? null,row?.etag ?? null,...(includeReminders?['reminders-v2']:[])]);
      let head;
      if (previousToken!==null) {
        const heads=await query("Title eq '"+date+"'",2,{metadataOnly:true,badge:true});
        requireValid(heads.length<=1 && (!heads.length || heads[0].date===date));
        head=heads[0];
        const token=version(head);
        if (token===previousToken) return {token,unchanged:true};
        if (!head && !includeReminders) return {token,ids:[]};
      }
      const row=await rawDay(date,true);
      if (head && (head.id!==row.id || head.etag!==row.etag)) throw failure('HANDOVER_CONFLICT');
      const current=includeReminders ? await find(date,false,row,true) : row;
      const day=view(current), token=version(row);
      if (day.state!=='open') return {token,ids:[],...(includeReminders?{reminders:[],finishedIds:[]}:{})};
      let roots=day.notes.filter(n=>!n.replyTo && n.authorId!==userId && (!n.carryFrom || n.carryFrom===date));
      if (!includeReminders) {
        const slots=new Map();
        const required=new Map(roots.filter(n=>n.important && n.editId).map(n=>[n.id,n.editId]));
        recordSeen(slots,receipts(day),required);
        await creditAuthors(roots,slots);
        roots=roots.filter(n=>!n.carryForward || holdsReminder(n.task) || !complete(n,slots.get(n.id)));
      }
      const ids=roots.filter(n=>!n.task?.finishedAt).map(n=>n.id);
      if (!includeReminders) return {token,ids};
      const finishedIds=roots.filter(n=>n.task?.finishedAt).map(n=>n.id);
      const reminders=day.notes.filter(n=>!n.replyTo && n.task?.remindAt && !n.task.finishedAt)
        .map(n=>({id:n.id,at:n.task.remindAt}));
      return {token,ids,finishedIds,reminders};
    }

    async function find(date,archive=false,loaded=null,activityOnly=false) {
      const target=loaded || await rawDay(date,activityOnly);
      if (target.document.state!=='open') return target;
      const history=[];
      let scan={before:date,offset:0,remaining:0};
      while (scan.before) scan=await readCarryPage(scan,history,activityOnly);
      const active=new Map(), slots=new Map(), stopped=new Set();
      const tasks=new Map(),taskSources=new Map(),heldReminders=new Set();
      function applyTasks(entries,source) {
        for (const {id,task,finished,remindAt,held} of entries) {
          if (!active.has(id)) continue;
          requireValid(!active.get(id).replyTo);
          if (source!==date && (finished || task?.finishedAt)) stopped.add(id);
          taskSources.set(id,source);
          if (task ? holdsReminder(task) : held) heldReminders.add(id);
          else heldReminders.delete(id);
          if (task) tasks.set(id,task);
          else if (activityOnly && remindAt) tasks.set(id,{remindAt});
          else tasks.delete(id);
        }
      }
      const required=new Map(),editions=new Map();
      function include(note,source) {
        if (note.carryFrom && note.carryFrom!==source && note.editedOn!==source) return;
        if (stopped.has(note.id) || stopped.has(note.replyTo)) return;
        if (note.replyTo && !active.has(note.replyTo)) return;
        const prior=active.get(note.id);
        if (note.carryFrom && note.carryFrom!==source) {
          requireValid(prior && prior.authorId===note.authorId && prior.replyTo===note.replyTo
            && prior.carryFrom===note.carryFrom && prior.important===note.important && prior.carryForward===note.carryForward);
        } else requireValid(!prior);
        if (note.editId) {
          editions.set(note.id,note.editId);
          if (note.important && note.carryForward) {
            required.set(note.id,note.editId);
            slots.delete(note.id);
          }
        }
        active.set(note.id,note);
      }
      function applyStops(removed,historyOnly) {
        for (const removal of removed) {
          if (historyOnly && !removal.carryStop && !active.has(removal.id)) continue;
          for (const id of [removal.id,...removal.replies]) stopped.add(id);
        }
        for (const [id,note] of active) {
          if (stopped.has(id) || stopped.has(note.replyTo) ||
              (note.carryForward && !tasks.get(id)?.finishedAt && !heldReminders.has(id)
                && (historyOnly || !archive) && complete(note,slots.get(id)))) {
            active.delete(id);stopped.add(id);
            tasks.delete(id);taskSources.delete(id);
          }
        }
      }
      for (const change of history.reverse()) {
        for (const note of change.notes) include(note,change.date);
        applyTasks(change.tasks,change.date);
        recordSeen(slots,change.seen,required);applyStops(change.removed,true);
      }
      const inherited=active.size>0;
      const day=target.document;
      for (const note of day.notes) include(note,date);
      applyTasks(day.taskChanges || [],date);
      recordSeen(slots,receipts(day),required);
      applyStops(day.removedNotes || [],false);
      if (activityOnly) {
        // The index covers inherited reminders. A pending sixth (author)
        // vote is the only reason their eligibility can require original text.
        const undecided=new Map([...active].filter(([id,n])=>n.important && !heldReminders.has(id) &&
          tasks.get(id)?.remindAt && slots.get(id)?.size===readers.length-1));
        await readActiveText(undecided,history,taskSources,tasks,true);
        for (const [id,n] of undecided) active.set(id,n);
      } else await readActiveText(active,history,taskSources,tasks);
      await creditAuthors(active.values(),slots);
      if (archive && inherited) {
        // A historical author can be verified only after the text load. Retire
        // a completed inheritance without hiding anything saved on this date.
        const stored=new Set(day.notes.map(n=>n.id));
        for (const [id,n] of active) {
          if (!stored.has(id) && n.important && n.carryForward && !heldReminders.has(id) && complete(n,slots.get(id))) stopped.add(id);
        }
      }
      applyStops([],false);
      const notes=Array.from(active.values(),note=>note.carryForward
        ? {...note,carrySeen:readers.filter(name=>slots.get(note.id)?.has(name))} : note);
      const revision=inherited?JSON.stringify([target.etag,...history.map(change=>[change.date,change.etag])]):target.etag;
      return {...target,storedDay:day,revision,slots,stopped,tasks,editions,required,document:{...day,notes}};
    }

    async function listDays({ before, limit = 14 } = {}) {
      requireValid((before == null || validDate(before)) && Number.isInteger(limit) && limit >= 1 && limit <= 100);
      const rows = await query(before ? "Title lt '" + before + "'" : '', limit);
      let previous = before;
      for (const row of rows) {
        requireValid(!previous || row.document.date < previous);
        previous = row.document.date;
      }
      return rows.map(view);
    }

    async function getLatestClosed(before,includeSaved=false) {
      while (true) {
        const page = await listDays({ before, limit: 25 });
        if (!page.length) return null;
        const closed = page.find(day => day.closed || (includeSaved && day.savedMail));
        if (closed) return closed;
        before = page[page.length - 1].date;
      }
    }

    async function write(row, document, token) {
      const encoded = JSON.stringify(checked(document, document.date));
      // Reserve space within SharePoint's multiline field for the final receipt.
      if (encoded.length > (document.state === 'sent' ? 63999 : 60000)) throw failure('HANDOVER_FULL');
      const headers = { Accept: accept, 'Content-Type': accept, 'X-RequestDigest': token };
      const payload = { __metadata: { type: entityType }, Notat: encoded };
      let url = list + '/items';
      if (row.id) {
        url += '(' + row.id + ')';
        headers['IF-MATCH'] = row.etag;
        headers['X-HTTP-Method'] = 'MERGE';
      } else {
        payload.Title = document.date;
      }
      const response = await request({ method: 'POST', url, headers, data: JSON.stringify(payload) });
      if (response.status !== (row.id ? 204 : 201)) throw failure('HANDOVER_UNCONFIRMED');
    }

    async function mutate(date, equivalent, change, result = view, beforeWrite, checkMail=false) {
      requireValid(validDate(date));
      await ensureSchema();
      let row = await find(date);
      let user = await identity();
      for (let attempt = 0; attempt < 4; attempt++) {
        if (await equivalent(row.document, user, row)) return result(row, false);
        if (attempt) {
          // A retry can straddle local midnight or an account switch after the conflicting write.
          const current = await identity();
          if (current.id !== user.id) throw failure('HANDOVER_CONFLICT');
          user = current;
        }
        const next = await change(row, user);
        const visibleNotes=checkMail?next.notes.slice():null;
        if (row.storedDay && next.notes!==row.storedDay.notes) {
          // Acknowledgments hide a thread in the active view. They are never
          // delete instructions. Restore hidden stored rows in parent order.
          const visible=new Set(row.document.notes.map(n=>n.id));
          const hidden=row.storedDay.notes.filter(n=>!visible.has(n.id));
          const prior=new Set(next.notes.map(n=>n.id));
          const preserved=hidden.filter(n=>!prior.has(n.id));
          if (preserved.length) {
            const order=new Map(row.storedDay.notes.map((n,i)=>[n.id,i]));
            // New inherited parents must still precede any replies.
            for (const n of preserved) {
              const index=next.notes.findIndex(other=>(order.get(other.id)??Infinity)>order.get(n.id));
              next.notes.splice(index<0?next.notes.length:index,0,n);
            }
          }
          // Older releases only understand the first five names in carrySeen.
          next.notes=next.notes.map(n=>n.carrySeen?.includes('Lotte')
            ? {...n,carrySeen:n.carrySeen.filter(name=>name!=='Lotte')} : n);
        }
        if (checkMail) ensureMailFits(next,visibleNotes,row,user);
        let token;
        try { token = await digest(); } catch (error) { throw accessError(error); }
        if (beforeWrite) beforeWrite(await identity(),user);
        let writeError = null;
        try { await write(row, next, token); }
        catch (error) {
          if (error?.code === 'HANDOVER_INVALID' || error?.code === 'HANDOVER_FULL') throw error;
          writeError = accessError(error);
        }
        let fresh;
        try { fresh = await find(date); }
        catch (error) {
          if (writeError?.code === 'HANDOVER_ACCESS') throw writeError;
          const uncertain = failure('HANDOVER_UNCONFIRMED');
          uncertain.causeCode = error?.code;
          throw uncertain;
        }
        if (await equivalent(fresh.document, user, fresh)) return result(fresh, !writeError);
        if (writeError?.code === 'HANDOVER_ACCESS') throw writeError;
        // SharePoint can return 400, 409 or 500 for a concurrent unique Title insertion.
        // Only retry after reading the exact new row; the next write is ETag-conditional.
        const raced = row.id ? writeError?.status === 412
          : fresh.id && [400, 409, 500].includes(writeError?.status);
        if (!raced) throw failure('HANDOVER_UNCONFIRMED');
        row = fresh;
      }
      throw failure('HANDOVER_CONFLICT');
    }

    const savedMailLimit=55000,mailBodyLimit=48000;
    function withSavedMail(storedDay,notes,user,{id,subject,body,format=[],mentions=[]}) {
      const savedMail={id,subject,body,authorId:user.id,author:user.name,savedAt:user.time,noteIds:notes.map(n=>n.id)};
      const noteEdits=notes.filter(n=>n.editId).map(n=>[n.id,n.editId]);
      if (noteEdits.length) savedMail.noteEdits=noteEdits;
      if (format.length) savedMail.format=format;
      if (mentions.length) savedMail.mentions=mentions;
      return {...storedDay,savedMail};
    }

    function reserveReceipts(stored,notes,user) {
      const reserved={...stored},known=new Map();
      for (const receipt of receipts(stored)) {
        if (!known.has(receipt.id)) known.set(receipt.id,new Set());
        known.get(receipt.id).add(receipt.reader);
      }
      const roots=new Set();
      for (const root of notes) {
        if (!root.carryForward || root.replyTo) continue;
        roots.add(root.id);
        const seen=new Set([...(root.carrySeen||[]),...(known.get(root.id)||[])]);
        for (const reader of readers) {
          if (seen.has(reader)) continue;
          const {key,receipt}=receiptFor(root,user,reader,seen.size);
          if (reserved[key]===stored[key]) reserved[key]=[...(stored[key]||[])];
          reserved[key].push(receipt);
          seen.add(reader);
        }
      }
      if (roots.size) reserved.notes=stored.notes.map(n=>roots.has(n.id)?{...n,carrySeen:readers.filter(r=>r!=='Lotte')}:n);
      return reserved;
    }

    function ensureMailFits(storedDay,visibleNotes,prior,user) {
      // Retain hidden threads in the stored bytes. Only open, visible threads
      // belong in the mail, with today's task updates overlaid on inherited tasks.
      const tasks=new Map(prior.tasks);
      for (const {id,task} of storedDay.taskChanges||[]) tasks.set(id,task);
      const day=view({document:{...storedDay,notes:visibleNotes},tasks});
      // Another colleague may save after the remaining Set receipts. Reserve a
      // full title (255 JSON-escaped quotes), numeric ID, counters and a UUID.
      const max=Number.MAX_SAFE_INTEGER;
      const sender={id:max,name:'"'.repeat(255),time:user.time};
      function size(stored,visible) {
        const mail=handoverMailDraft(visible,{created:max,booked:max});
        const notes=handoverMailNotes(visible.notes);
        const projected=withSavedMail(reserveReceipts(stored,notes,sender),notes,sender,{...mail,id:'0'.repeat(36)});
        return {total:JSON.stringify(projected).length,body:mail.body.length};
      }
      const fits=({total,body})=>total<=savedMailLimit && body<=mailBodyLimit;
      const proposed=size(storedDay,day);
      if (!fits(proposed)) {
        // A legacy day can already exceed the reserve. Permit genuine reductions
        // while keeping the hard write and actual saved-mail limits unchanged.
        const before=size(prior.storedDay,view(prior));
        if (proposed.total>=before.total || proposed.body>Math.max(before.body,mailBodyLimit))
          throw failure('HANDOVER_FULL');
      }
      // A promotion must also fit when carried highlighting first takes effect.
      // Do not charge tomorrow for today's completed or non-carried threads.
      const members=new Set();
      const notes=handoverMailNotes(day.notes).filter(n=>{
        if (!n.carryForward && !members.has(n.replyTo)) return false;
        members.add(n.id);
        return true;
      });
      if (notes.some(n=>n.carryForward && n.carryFrom===day.date)) {
        const date=new Date(Date.parse(day.date)+86400000).toISOString().slice(0,10);
        const carried=notes.map(({task,...note})=>({...note,carryFrom:note.carryFrom||day.date}));
        const tomorrow={...empty(date),notes:carried};
        if (!fits(size(tomorrow,tomorrow))) throw failure('HANDOVER_FULL');
      }
    }

    function carryFields(date,important) {
      return {carryForward:true,carryFrom:date,...(important?{}:{keepUntilRemoved:true})};
    }

    function receiptFor(root,user,reader,priorCount) {
      // Older clients reject new reader names and retire after five votes.
      const key=reader==='Lotte' || priorCount>=4 ? 'carryExtra':'carryAcknowledgments';
      const forEdit=root.important?root.editId:undefined;
      const receipt={id:root.id,reader,byId:user.id,at:user.time,six:true};
      if (forEdit) receipt.forEdit=forEdit;
      if (!root.important && !root.keepUntilRemoved) receipt.keepUntilRemoved=true;
      return {key,receipt};
    }

    function withReceipt(day,root,user,reader,priorCount=0) {
      const {key,receipt}=receiptFor(root,user,reader,priorCount);
      const next={...day};
      for (const k of ['carryAcknowledgments','carryExtra']) {
        if (next[k]) next[k]=next[k].filter(ack=>ack.id!==root.id || ack.forEdit===receipt.forEdit);
      }
      return {...next,[key]:[...(next[key] || []),receipt]};
    }

    async function checkedNoteChange(next,note,user) {
      if (note?.carryForward && note.authorId===user.id && handoverWorkDate(user.time)===next.date) {
        const reader=await currentReader(user);
        if (reader) next=withReceipt(next,note,user,reader);
      }
      return next;
    }

    function verifyReceiptAccount(current,previous) {
      if (current.id!==previous.id || current.name!==previous.name) throw failure('HANDOVER_FORBIDDEN');
      // Compare server workdays around digest retrieval, never replace the selected date.
      if (handoverWorkDate(current.time)!==handoverWorkDate(previous.time)) throw failure('HANDOVER_DATE');
    }

    async function addNote(date, input) {
      requireValid(input && validId(input.id) && validText(input.text, 12000)
        && (input.expectedUserId===undefined || positiveId(input.expectedUserId))
        && (input.important == null || typeof input.important === 'boolean')
        && (input.carryForward===undefined || typeof input.carryForward==='boolean')
        && (!input.carryForward || !input.replyTo)
        && (input.replyTo == null || validId(input.replyTo)));
      const { id, text } = input;
      const important = input.important === true, replyTo = input.replyTo ?? null;
      const format = formatOf(input, text);
      const mentions = mentionsOf(input,text);
      return mutate(date, (document, user) => {
        if (input.expectedUserId!==undefined && input.expectedUserId!==user.id) throw failure('HANDOVER_FORBIDDEN');
        const note = document.notes.find(entry => entry.id === id);
        if (!note) return false;
        if ((note.carryFrom && note.carryFrom!==date) || (input.carryForward && !note.carryForward)
          || note.authorId !== user.id || note.text !== text || note.important !== important || note.replyTo !== replyTo
          || JSON.stringify(formatOf(note, note.text)) !== JSON.stringify(format)
          || JSON.stringify(note.mentions||[]) !== JSON.stringify(mentions)) throw failure('HANDOVER_CONFLICT');
        return true;
      }, (row, user) => {
        const day = row.document;
        if (day.state !== 'open') throw failure('HANDOVER_CLOSED');
        if (row.stopped?.has(id) || row.stopped?.has(replyTo)) throw failure('HANDOVER_CONFLICT');
        if (day.removedNotes?.some(r => r.id === id || r.replies.includes(id)
          || r.id === replyTo || r.replies.includes(replyTo))) throw failure('HANDOVER_CONFLICT');
        if (replyTo) {
          let root=day.notes.find(n=>n.id===replyTo);
          while (root?.replyTo) root=day.notes.find(n=>n.id===root.replyTo);
          if (!root || row.tasks.get(root.id)?.finishedAt) throw failure('HANDOVER_CONFLICT');
        }
        const note = { id, text, important, replyTo,
          authorId: user.id, author: user.name, initials: user.initials, createdAt: user.time };
        if (format.length) note.format = format;
        if (mentions.length) note.mentions = mentions;
        if (input.carryForward) Object.assign(note,carryFields(date,important));
        const next = { ...day, notes: [...day.notes, note] };
        return checkedNoteChange(next,note,user);
      },view,verifyReceiptAccount,true);
    }

    async function editNote(date,input) {
      requireValid(input && validId(input.id) && validId(input.editId) && input.editId!==input.id &&
        positiveId(input.expectedUserId) && input.expected?.id===input.id && validText(input.text,12000));
      const {id,expected,expectedUserId,editId,text}=input;
      const format=formatOf(input,text),mentions=mentionsOf(input,text);
      const content=n=>JSON.stringify([n.text,formatOf(n,n.text),mentionsOf(n,n.text)]);
      const original=content(expected),desired=JSON.stringify([text,format,mentions]);
      const matches=n=>n.editId===expected.editId && n.replyTo===expected.replyTo &&
        n.important===expected.important && n.createdAt===expected.createdAt && content(n)===original;
      function verify(user) {
        if (user.id!==expectedUserId || expected.authorId!==user.id) throw failure('HANDOVER_FORBIDDEN');
        if (handoverWorkDate(user.time)!==date) throw failure('HANDOVER_DATE');
      }
      return mutate(date,(day,user)=>{
        verify(user);
        if (day.state!=='open') throw failure('HANDOVER_CLOSED');
        const n=day.notes.find(entry=>entry.id===id);
        if (!n) throw failure('HANDOVER_CONFLICT');
        if (n.authorId!==user.id) throw failure('HANDOVER_FORBIDDEN');
        if (n.editId===editId && content(n)===desired) return true;
        if (n.editId===editId || !matches(n)) throw failure('HANDOVER_CONFLICT');
        return original===desired;
      },(row,user)=>{
        verify(user);
        const day=row.document;
        const prior=day.notes.find(n=>n.id===id);
        const edit={id,authorId:user.id,editId,editedAt:user.time,editedOn:date,text,format,mentions};
        const updated=replaceContent(prior,edit);
        const next={...day,notes:day.notes.map(n=>n.id===id?updated:n)};
        if (prior.carryFrom && prior.carryFrom!==date) {
          next.carryEdits=[...(day.carryEdits||[]).filter(n=>n.id!==id),edit];
        }
        if (prior.carryForward && prior.important) {
          updated.carrySeen=[];
          for (const key of ['carryAcknowledgments','carryExtra']) {
            if (next[key]) next[key]=next[key].filter(ack=>ack.id!==id);
          }
        }
        return checkedNoteChange(next,prior.important?updated:null,user);
      },view,verify,true);
    }

    function promoteCarry(day,id,user) {
      const next={...day,notes:day.notes.map(n=>n.id===id ? {...n,...carryFields(day.date,n.important)} : n)};
      return checkedNoteChange(next,next.notes.find(n=>n.id===id),user);
    }

    async function markCarryForward(date,input) {
      requireValid(input && validId(input.id));
      return mutate(date,(day)=>{
        if (day.state!=='open') throw failure('HANDOVER_CLOSED');
        const note=day.notes.find(n=>n.id===input.id);
        if (!note || note.replyTo) throw failure('HANDOVER_CONFLICT');
        return note.carryForward===true;
      },(row,user)=>promoteCarry(row.document,input.id,user),view,verifyReceiptAccount,true);
    }

    async function currentReader(user) {
      const reader=await resolveCarryReader({site,read,user});
      return readers.includes(reader)?reader:'';
    }

    async function acknowledgeCarry(date,input) {
      requireValid(input && validId(input.id) && (input.expectedUserId===undefined || positiveId(input.expectedUserId)));
      const id=input.id;
      let reader,byId,verifiedUser;
      async function verify(user) {
        if (input.expectedUserId!==undefined && input.expectedUserId!==user.id) throw failure('HANDOVER_FORBIDDEN');
        if (user===verifiedUser) return;
        const current=await currentReader(user);
        if (!current || (reader && (reader!==current || byId!==user.id))) throw failure('HANDOVER_FORBIDDEN');
        reader=current;
        byId=user.id;
        verifiedUser=user;
      }
      return mutate(date,async(day,user,row)=>{
        await verify(user);
        if ((row.editions?.get(id)||null)!==(input.expectedEditId??null)) throw failure('HANDOVER_CONFLICT');
        const slots=row.slots?.get(id);
        if (slots && Array.from(slots.values()).some(ack=>ack.byId===byId && ack.reader!==reader)) throw failure('HANDOVER_FORBIDDEN');
        const receipt=slots?.get(reader) ||
          receipts(day).find(ack=>ack.id===id && ack.reader===reader && ack.forEdit===row.required?.get(id));
        if (receipt) {
          if (receipt.byId!==byId) throw failure('HANDOVER_FORBIDDEN');
          return true;
        }
        if (day.state!=='open') throw failure('HANDOVER_CLOSED');
        return false;
      },async(row,user)=>{
        await verify(user);
        if (handoverWorkDate(user.time)!==date) throw failure('HANDOVER_DATE');
        const root=row.document.notes.find(n=>n.id===id && n.carryForward);
        if (!root) throw failure('HANDOVER_CONFLICT');
        const next=withReceipt(row.document,root,user,reader,row.slots?.get(id)?.size);
        // A live, older reminder may receive its sixth Set after the update.
        const task=row.tasks.get(id);
        return root.important && task?.remindAt && !holdsReminder(task)
          ? withTask(next,id,{...task,holdForReminder:true}) : next;
      },row=>({...view(row),carryReceipt:{id,reader,byId,complete:row.slots?.get(id)?.size===readers.length}}),verifyReceiptAccount);
    }

    function withTask(day,id,task) {
      const changes=(day.taskChanges || []).filter(t=>t.id!==id);
      return {...day,taskChanges:[...changes,{id,task}]};
    }

    async function updateTask(date,input) {
      requireValid(input && validId(input.id) && validId(input.taskId) && positiveId(input.expectedUserId)
        && (input.expectedEditId===null || validId(input.expectedEditId))
        && (input.expectedTaskId===null || validId(input.expectedTaskId))
        && input.taskId!==input.expectedTaskId && taskActions.includes(input.action)
        && (input.action==='remind'?validTime(input.remindAt):input.remindAt===undefined));
      const {id,action,taskId,expectedEditId,expectedUserId,expectedTaskId,remindAt}=input;
      function verify(user,previous) {
        if (expectedUserId!==user.id) throw failure('HANDOVER_FORBIDDEN');
        if (handoverWorkDate(user.time)!==date) throw failure('HANDOVER_DATE');
        if (previous && action==='remind') {
          verifyReceiptAccount(user,previous);
          requireValid(Date.parse(remindAt)>Date.parse(user.time));
        }
      }
      return mutate(date,(day,user,row)=>{
        verify(user);
        if (day.state!=='open') throw failure('HANDOVER_CLOSED');
        const note=day.notes.find(n=>n.id===id && !n.replyTo);
        if ((row.editions.get(id) || null)!==expectedEditId) throw failure('HANDOVER_CONFLICT');
        // A sixth Set can hide the root immediately on reopening it. Verify the
        // exact committed operation in today's row before declaring a conflict.
        const task=note ? row.tasks.get(id) : day.taskChanges?.find(t=>t.id===id)?.task;
        if (!note && (task?.id!==taskId || !row.stopped.has(id)
            || !row.storedDay.notes.some(n=>n.id===id && !n.replyTo))) throw failure('HANDOVER_CONFLICT');
        if (task?.id===taskId) {
          if (task.byId!==user.id || task.action!==action || (action==='remind' && task.remindAt!==remindAt))
            throw failure('HANDOVER_CONFLICT');
          return true;
        }
        if ((task?.id || null)!==expectedTaskId || Boolean(task?.finishedAt)!==(action==='reopen')
            || (action==='take' && task?.ownerId) || (action==='release' && !task?.ownerId)
            || (action==='cancelReminder' && !task?.remindAt)) throw failure('HANDOVER_CONFLICT');
        if (action==='remind') requireValid(Date.parse(remindAt)>Date.parse(user.time));
        return false;
      },(row,user)=>{
        verify(user);
        const task={...row.tasks.get(id),id:taskId,action,byId:user.id};
        if (action==='take') {task.ownerId=user.id;task.ownerName=user.name;}
        if (action==='release') {delete task.ownerId;delete task.ownerName;}
        if (action==='finish') {task.finishedAt=user.time;task.finishedBy=user.name;}
        if (action==='reopen') {delete task.finishedAt;delete task.finishedBy;}
        if (action==='remind') {task.remindAt=remindAt;task.reminderId=taskId;task.reminderById=user.id;}
        if (action==='finish' || action==='cancelReminder') {
          delete task.remindAt;delete task.reminderId;delete task.reminderById;
        }
        const root=row.document.notes.find(n=>n.id===id);
        if (root.important && task.remindAt) task.holdForReminder=true;
        else delete task.holdForReminder;
        // A per-day delta survives legacy tabs that reconstruct inherited notes
        // from their creation date. Never change an earlier handover or saved mail.
        const next=withTask(row.document,id,task);
        if (action==='remind' && !root.carryForward && handoverWorkDate(remindAt)!==date)
          return promoteCarry(next,id,user);
        return next;
      },view,verify,true);
    }

    async function removeNote(date, input) {
      requireValid(input && validId(input.id) && Array.isArray(input.expectedReplies));
      const id = input.id;
      const expected = new Set(input.expectedReplies);
      requireValid(expected.size === input.expectedReplies.length && !expected.has(id));
      for (const replyId of expected) requireValid(validId(replyId));
      const selected = new Set([id, ...expected]);
      const edits=input.expectedEdits??Array(selected.size).fill(null);
      requireValid(Array.isArray(edits) && edits.length===selected.size && edits.every(v=>v===null||validId(v)));
      let firstSnapshot = null;
      const sameReplies = ids => ids.length === expected.size && ids.every(replyId => expected.has(replyId));
      return mutate(date, (day, user) => {
        const receipt = day.removedNotes?.find(entry => entry.id === id);
        if (!receipt) return false;
        if (receipt.byId !== user.id || !sameReplies(receipt.replies)) throw failure('HANDOVER_CONFLICT');
        return true;
      }, (row, user) => {
        const day = row.document;
        if (date !== handoverWorkDate(user.time)) throw failure('HANDOVER_DATE');
        if (day.state !== 'open') throw failure('HANDOVER_CLOSED');
        if ((row.tasks.get(id)?.id || null)!==(input.expectedTaskId ?? null)) throw failure('HANDOVER_CONFLICT');
        const replies = day.notes.filter(note => note.replyTo === id).map(note => note.id);
        if (!day.notes.some(note => note.id === id) || !sameReplies(replies)
          || day.notes.some(note => expected.has(note.replyTo))) throw failure('HANDOVER_CONFLICT');
        const snapshot = JSON.stringify(day.notes.filter(note => selected.has(note.id)));
        const versions=new Map(day.notes.map(n=>[n.id,n.editId||null]));
        if ([...selected].some((key,i)=>versions.get(key)!==edits[i])) throw failure('HANDOVER_CONFLICT');
        if (firstSnapshot !== null && snapshot !== firstSnapshot) throw failure('HANDOVER_CONFLICT');
        firstSnapshot = snapshot;
        const receipt = { id, replies, byId: user.id, at: user.time };
        let root=day.notes.find(note=>note.id===id);
        while (root?.replyTo) root=day.notes.find(note=>note.id===root.replyTo);
        if (root?.carryForward) receipt.carryStop=true;
        return { ...day, notes: day.notes.filter(note => !selected.has(note.id)),
          ...(day.taskChanges?{taskChanges:day.taskChanges.filter(n=>!selected.has(n.id))}:{}),
          ...(day.carryEdits?{carryEdits:day.carryEdits.filter(n=>!selected.has(n.id))}:{}),
          removedNotes: [...(day.removedNotes || []), receipt] };
      },view,verifyReceiptAccount);
    }

    // Only the explicit save updates this optional snapshot. Never persist a filtered
    // display projection in place of the underlying event ledger when saving mail.
    async function saveMail(date,input) {
      requireValid(input && validId(input.id) && validText(input.subject,255) && !/[\r\n]/.test(input.subject)
        && validText(input.body,mailBodyLimit) && positiveId(input.authorId));
      const {id,subject,body,revision,authorId}=input;
      const format=handoverFormatRanges(body,input.format,63);
      const mentions=mentionsOf(input,body);
      return mutate(date,(day,user)=>{
        if (user.id!==authorId) throw failure('HANDOVER_CONFLICT');
        const prior=day.savedMail;
        if (prior?.id!==id) return false;
        if (prior.authorId!==authorId || prior.subject!==subject || prior.body!==body ||
            JSON.stringify(prior.format||[])!==JSON.stringify(format) ||
            JSON.stringify(prior.mentions||[])!==JSON.stringify(mentions)) throw failure('HANDOVER_CONFLICT');
        return true;
      },(row,user)=>{
        if (row.document.state!=='open') throw failure('HANDOVER_CLOSED');
        if (revision!==(row.revision??row.etag)) throw failure('HANDOVER_CONFLICT');
        const notes=handoverMailNotes(view(row).notes);
        const next=withSavedMail(row.storedDay,notes,user,{id,subject,body,format,mentions});
        if (JSON.stringify(next).length>savedMailLimit) throw failure('HANDOVER_FULL');
        return next;
      },view,verifyReceiptAccount);
    }

    async function prepareOutlook(date, input) {
      requireValid(input && validId(input.id) && validText(input.subject, 255) && !/[\r\n]/.test(input.subject)
        && validText(input.body, 48000) && (input.revision === null || typeof input.revision === 'string') && positiveId(input.authorId));
      const { id, subject, body, revision, authorId } = input;
      const format = formatOf(input, body);
      return mutate(date, (document, user) => {
        if (authorId !== user.id) throw failure('HANDOVER_CONFLICT');
        if (document.outlookCancellations?.some(entry => entry.id === id)) throw failure('HANDOVER_CONFLICT');
        const delivery = document.delivery;
        if (!delivery || delivery.id !== id) return false;
        if (delivery.requestedById !== user.id || delivery.subject !== subject || delivery.body !== body
          || JSON.stringify(formatOf(delivery, delivery.body)) !== JSON.stringify(format)) {
          throw failure('HANDOVER_CONFLICT');
        }
        return true;
      }, (row, user) => {
        if (row.document.state !== 'open') throw failure('HANDOVER_CLOSED');
        if (revision !== (row.revision ?? row.etag)) throw failure('HANDOVER_CONFLICT');
        const delivery = { id, source: 'manual-outlook', signatureMode: 'outlook',
          subject, body, requestedById: user.id,
          requestedBy: user.name, requestedAt: user.time, finishedAt: null, receipt: null };
        if (format.length) delivery.format = format;
        return { ...row.document, state: 'outlook', delivery };
      }, (row, wrote) => ({ ...view(row), openDraft: wrote && row.document.state === 'outlook' }),verifyReceiptAccount);
    }

    function finishOutlook(date, input, confirm) {
      return mutate(date, (document, user) => {
        requireValid(input && validId(input.id));
        const cancelled = document.outlookCancellations?.find(entry => entry.id === input.id);
        if (cancelled) {
          if (cancelled.byId !== user.id) throw failure('HANDOVER_FORBIDDEN');
          if (confirm) throw failure('HANDOVER_CONFLICT');
          return true;
        }
        const delivery = document.delivery;
        if (!delivery || delivery.source !== 'manual-outlook' || delivery.id !== input.id) throw failure('HANDOVER_CONFLICT');
        if (delivery.requestedById !== user.id) throw failure('HANDOVER_FORBIDDEN');
        if (document.state === 'outlook') return false;
        if (confirm && document.state === 'sent') return true;
        throw failure('HANDOVER_CLOSED');
      }, (row, user) => {
        const day = row.document;
        if (confirm) {
          return { ...day, state: 'sent', delivery: { ...day.delivery, receipt: 'manual-outlook', finishedAt: user.time } };
        }
        const cancelled = { id: input.id, byId: user.id, at: user.time };
        return { ...day, state: 'open', delivery: null, outlookCancellations: [...(day.outlookCancellations || []), cancelled] };
      },view,verifyReceiptAccount);
    }

    return { async getDay(date,{archive=false}={}) { return view(await find(date,archive)); }, getLatestClosed, listDays, addNote, removeNote,
      getNoteActivity, editNote, markCarryForward, acknowledgeCarry, updateTask, saveMail, prepareOutlook,
      confirmOutlook: (date, input) => finishOutlook(date, input, true),
      cancelOutlook: (date, input) => finishOutlook(date, input, false),
      async getCurrentUser({withCarryReader=false,badge=false}={}) {
        const user=await identity(badge), {id,name,initials}=user;
        return withCarryReader?{id,name,initials,carryReader:await currentReader(user)}:{id,name,initials};
      } };
  }

  function createHandoverDependencies() {
    const store = createHandoverStore();
    const danishDay = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Europe/Copenhagen', year: 'numeric', month: '2-digit', day: '2-digit'
    });
    const today = () => handoverWorkDate(new Date());
    const index = new URL('/index.php', ORIGIN).href;
    const bookedUrl = date => index + '?page=vis_vagter_booket_idag&dato=' + date;
    const validCount = n => Number.isSafeInteger(n) && n >= 0;
    const unknownCounts = () => ({ created: null, booked: null });

    async function readPage(url) {
      return fetchDocument(url, {redirect:'error', mode:'same-origin'});
    }

    function dashboardCounts(doc, date) {
      const tables = [...doc.querySelectorAll('#aktivitet_idag table.formtable, #themaincontent .dashboard_content_inner table.formtable')]
        .filter(table => [...table.rows].some(row => row.cells[0]?.textContent.trim() === 'Booket:'));
      if (tables.length !== 1) return unknownCounts();
      const rows = [...tables[0].rows];
      function cells(label) {
        const found = rows.filter(row => row.cells[0]?.textContent.trim() === label);
        return found.length === 1 && found[0].cells.length === 2 ? found[0].cells[1] : null;
      }
      function number(cell) {
        const text = cell?.textContent.trim();
        if (!text || !/^\d+$/.test(text)) return null;
        const n = Number(text);
        return validCount(n) ? n : null;
      }
      const booked = cells('Booket:');
      const links = booked?.querySelectorAll('a[href]');
      if (links?.length !== 1 || new URL(links[0].getAttribute('href'), index).href !== bookedUrl(date)) {
        return unknownCounts();
      }
      return { created: number(cells('Oprettet:')), booked: number(booked) };
    }

    function datedBookings(doc) {
      const panels = doc.querySelectorAll('#themaincontent');
      if (panels.length !== 1) return null;
      const panel = panels[0], tables = panel.querySelectorAll('table.vagtlist');
      if (tables.length !== 1) return null;
      const controls = panel.querySelectorAll('a,button,input,select,[role="button"],[rel="next"]');
      if ([...controls].some(el => !el.closest('tr[id^="vagtrow_booket_"]'))) return null;
      const [heading, ...rows] = tables[0].rows;
      if (!heading) return null;
      const labels = [...heading.cells].map(cell => cell.textContent.trim());
      if (rows.length === 1 && rows[0].cells.length === 1
        && rows[0].cells[0].textContent.trim() === 'Ingen vagter fundet'
        && labels.join('|') === 'Dato|Tidsrum|Timer|Uddannelse|Vikar|Kunde') return 0;
      const col = labels.indexOf('Vagt ID');
      if (col < 0 || labels.lastIndexOf('Vagt ID') !== col || !labels.includes('Kunde') || !labels.includes('Vikar')) return null;
      const seen = new Set();
      for (const row of rows) {
        if (row.cells.length === 1 && row.cells[0].classList.contains('rapport_grupper_header')
          && (row.hidden || row.style.display === 'none')) continue;
        const id = row.cells[col]?.textContent.trim();
        if (row.cells.length !== labels.length || !id || !/^\d+$/.test(id)
          || row.id !== 'vagtrow_booket_' + id || seen.has(id)) return null;
        seen.add(id);
      }
      return seen.size || null;
    }

    async function countsFor(date) {
      let counts = unknownCounts();
      if (date === danishDay.format(new Date())) {
        try { counts = dashboardCounts(await readPage(index), date); }
        catch (_) { /* A dated booking list can still confirm the booked count. */ }
      }
      if (counts.booked === null) {
        try { counts.booked = datedBookings(await readPage(bookedUrl(date))); }
        catch (_) { /* A missing figure stays unknown until confirmed by the author. */ }
      }
      return counts;
    }

    async function getMail(day, overrides = {}) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day?.date) || !Array.isArray(day.notes)) throw new Error('Ugyldig arbejdsdag.');
      const stamp = new Date(day.date + 'T12:00:00Z');
      if (!Number.isFinite(stamp.getTime()) || stamp.toISOString().slice(0,10) !== day.date) throw new Error('Ugyldig arbejdsdag.');
      const [sourceCounts, user] = await Promise.all([countsFor(day.date), store.getCurrentUser().catch(() => null)]);
      const counts = { ...sourceCounts };
      for (const key of ['created','booked']) {
        if (counts[key] === null && validCount(overrides?.[key])) counts[key] = overrides[key];
      }
      const verifiedSender = Number.isSafeInteger(user?.id) && user.id > 0 && typeof user.name === 'string'
        && !!user.name.trim() && !/[\r\n]/.test(user.name);
      const content=handoverMailContent(day,counts);
      return { ...content,
        complete: verifiedSender && counts.created !== null && counts.booked !== null && content.body.length <= 48000,
        authorId: verifiedSender ? user.id : null, signatureName: verifiedSender ? user.name.trim() : null, counts, sourceCounts };
    }

    let archiveFolders = null, pendingFolders = null;
    function checkedFolder(value) {
      if (typeof value !== 'string' || value.length > 4096 || /[\s\\?#]/.test(value)) return null;
      const url = new URL(value);
      if (!['https://outlook.cloud.microsoft','https://outlook.office.com','https://outlook.office365.com'].includes(url.origin)
        || url.username || url.password) return null;
      const parts = url.pathname.match(/^\/mail\/([^/]+)\/([^/]+)\/?$/);
      if (!parts || decodeURIComponent(parts[1]).toLowerCase() !== 'vikar@ajourcare.dk') return null;
      const id = decodeURIComponent(parts[2]);
      if (!/^[A-Za-z0-9+/_-]{12,}={0,2}$/.test(id)) return null;
      return url.href;
    }

    async function readArchiveFolders() {
      const title = 'OverleveringArkivV1';
      const filter = encodeURIComponent("Title eq '" + title + "'");
      const response = await gmRequest({spStep:'handoverMail',url:spListBaseUrl() + '/items?$select=Title,SetupData&$filter=' + filter + '&$top=2',
        headers:{Accept:'application/json;odata=nometadata','Cache-Control':'no-cache'}});
      const data = JSON.parse(response.responseText);
      const rows = data?.value ?? data?.d?.results;
      if (data?.['@odata.nextLink'] || data?.['odata.nextLink'] || data?.d?.__next || !Array.isArray(rows)
        || rows.length !== 1 || rows[0]?.Title !== title || typeof rows[0].SetupData !== 'string') return null;
      const setting = JSON.parse(rows[0].SetupData);
      if (setting?.schema !== 1) return null;
      const weekly = checkedFolder(setting.weeklyFolder), daily = checkedFolder(setting.dailyFolder);
      if (!weekly || !daily || decodeURIComponent(new URL(weekly).pathname.split('/')[3])
        === decodeURIComponent(new URL(daily).pathname.split('/')[3])) return null;
      return {weekly, daily};
    }

    function getArchiveFolders() {
      if (archiveFolders) return Promise.resolve(archiveFolders);
      if (!pendingFolders) {
        pendingFolders = readArchiveFolders().then(value => (archiveFolders = value)).catch(() => null)
          .finally(() => { pendingFolders = null; });
      }
      return pendingFolders;
    }

    async function getWeeklyReports() {
      const folders = await getArchiveFolders();
      if (folders) return [{ title:'UGERAPPORTER i Outlook', linkLabel:'Åbn UGERAPPORTER i Outlook', url:folders.weekly }];
      return [{ title:'Ugerapporter i Outlook', linkLabel:'Åbn fælles indbakke', url:'https://outlook.office.com/mail/vikar@ajourcare.dk/inbox/',
        lines:[{text:'Søg efter “Overdragelsesreferat” i den fælles indbakke.'}] }];
    }
    async function getDailyArchiveUrl() { return (await getArchiveFolders())?.daily || null; }
    return { store, today, getMail, getWeeklyReports, getDailyArchiveUrl };
  }

  function handoverProfileLink(id,name) {
    handoverMentionRanges(name,[[0,name.length,id]]);
    const a=document.createElement('a');
    a.href='https://ajourcare.temponizer.dk/index.php?page=showvikaroplysninger&vikar_id='+id;
    a.target='_blank';a.rel='noopener noreferrer';
    a.dataset.workerId=id;a.dataset.workerName=name;
    a.contentEditable='false';a.textContent=name;
    a.style.cssText='color:#174c85;font-style:italic;text-decoration:none';
    return a;
  }

  // This is the worker subsection of the normal search. Number and internal ID
  // are different. Never derive a profile ID from the printed number or name.
  async function searchHandoverWorkers(term) {
    function invalid(){throw Error('Vikaropslaget kunne ikke kontrolleres.');}
    if (typeof term!=='string' || !/^[\p{L}\p{M}’'-]{3,64}$/u.test(term) ||
        (term.match(/\p{L}/gu)||[]).length<3) invalid();
    const url=ORIGIN+'/index.php';
    const doc=await fetchDocument(url,{method:'POST',redirect:'error',
      headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','X-Requested-With':'XMLHttpRequest'},
      body:new URLSearchParams({page:'do_gen_search',ajax:'true',term}).toString()});
    if(doc.querySelector('#login-form,form[action*="login"]')) invalid();
    const clean=n=>n.textContent.replace(/\s+/g,' ').trim();
    const tables=Array.from(doc.querySelectorAll('table')).filter(t=>{
      const headers=Array.from(t.rows[0]?.cells||[],clean);
      return [5,6].includes(headers.length) && !headers[5] &&
        headers.slice(0,5).join('|')==='Nr|Navn|Postnummer/by|Telefon|Uddannelse';
    });
    if(tables.length!==1) invalid();
    const table=tables[0], rows=Array.from(table.rows).slice(1);
    const heading=table.previousElementSibling;
    const paging=heading && clean(heading).match(/\((\d+)\s*[-–]\s*(\d+)\s+af\s+(\d+)\s+resultater?\)/i);
    if (!rows.length) invalid();
    if (rows.length===1 && rows[0].cells.length===1 && [5,6].includes(rows[0].cells[0].colSpan) &&
        clean(rows[0])==='Der blev ikke fundet nogen vikarer' && !(Number(paging?.[3])>0)) return [];
    if (paging && (Number(paging[1])!==1 || Number(paging[2])!==rows.length || Number(paging[3])<rows.length)) invalid();
    function profile(cell) {
      const links=cell.querySelectorAll('a[href]');
      if(links.length!==1) invalid();
      const u=new URL(links[0].getAttribute('href'),url), id=u.searchParams.get('vikar_id');
      if(u.origin!==ORIGIN || u.username || u.password || u.pathname!=='/index.php' ||
         u.searchParams.size!==2 || u.searchParams.get('page')!=='showvikaroplysninger' ||
         !/^[1-9]\d{0,11}$/.test(id||'')) invalid();
      return {id,label:clean(links[0])};
    }
    const seen=new Map(), numbers=new Map(), result=[];
    const fold=t=>t.normalize('NFC').toLocaleLowerCase('da-DK');
    for (const row of rows) {
      if (![5,6].includes(row.cells.length)) invalid();
      const {id,label:number}=profile(row.cells[0]), person=profile(row.cells[1]), name=person.label;
      if(person.id!==id || !/^\d{1,12}$/.test(number)) invalid();
      handoverMentionRanges(name,[[0,name.length,id]]);
      const prior=seen.get(id);
      if (prior && (prior.name!==name || prior.number!==number)) invalid();
      if (prior) continue;
      if (numbers.has(number)) invalid();
      const worker={id,name,number};seen.set(id,worker);numbers.set(number,id);
      if (fold(name).includes(fold(term))) result.push(worker);
    }
    if (paging && Number(paging[3])>rows.length) result.more=true;
    return result;
  }

  // No mail credentials, recipient or message body cross the queue boundary.
  // SharePoint permissions and each personal flow enforce authorization independently.
  function createHandoverSender(store,{mode='standard',site=TP_MAIL_PUSH.spSite,request=gmRequest,
    digest=getSharePointDigest,today=()=>handoverWorkDate(new Date())}={}) {
    // Older clients must never activate on a queue-only deployment.
    const queueOnly=mode==='queue-only';
    const setting=queueOnly?'OverleveringSendV2':'OverleveringSendV1';
    const list=name=>site.replace(/\/$/,'')+"/_api/web/lists/getbytitle('"+name+"')";
    const queue=list('TemponizerOverleveringSend'), settings=list('TemponizerSettings');
    const status=list('TemponizerOverleveringSendStatus');
    const uuid=id=>typeof id==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
    async function read(url) {
      const r=await request({method:'GET',spStep:'handoverMail',url,headers:{'Accept':'application/json;odata=nometadata','Cache-Control':'no-cache'}});
      if(r.status!==200) throw Error();
      const json=JSON.parse(r.responseText);
      return Object.hasOwn(json,'d')?json.d:json;
    }
    async function single(base,fields,title,allowEmpty=false) {
      const json=await read(base+'/items?$select=Title,'+fields+'&$top=2&$filter='+encodeURIComponent("Title eq '"+title+"'"));
      if(Object.hasOwn(json,'value')===Object.hasOwn(json,'results') ||
         json['odata.nextLink']||json['@odata.nextLink']||json.__next||json.error||json['odata.error']) throw Error();
      const rows=json.value??json.results;
      if(!Array.isArray(rows)) throw Error();
      for(const field of ['odata.count','@odata.count','__count']){
        if(Object.hasOwn(json,field) && json[field]!==rows.length && json[field]!==String(rows.length)) throw Error();
      }
      if(allowEmpty && !rows.length) return null;
      if(rows.length!==1||rows[0].Title!==title) throw Error();
      return rows[0];
    }
    async function sameOwner(id) {
      const user=await store.getCurrentUser({withCarryReader:true});
      return !!user.carryReader && user.id===id;
    }
    async function disabledReason(id) {
      try {
        if(!queueOnly && mode!=='standard') return 'setup';
        if(!Number.isSafeInteger(id)||id<1) return 'account';
        const row=await single(settings,'Enabled,SetupData',setting);
        if(row.Enabled!==true) return row.Enabled===false?'setup':'read';
        if(row.SetupData===undefined) return 'read';
        let data;
        try {data=JSON.parse(row.SetupData);} catch {return 'setup';}
        if(!Array.isArray(data?.senderIds) || !data.senderIds.every(n=>Number.isSafeInteger(n)&&n>0)) return 'setup';
        if(!data.senderIds.includes(id)) return 'account';
        if(queueOnly) {
          if(data.schema!==2 || data.mode!==mode || Object.keys(data).length!==3 ||
             new Set(data.senderIds).size!==data.senderIds.length) return 'setup';
        } else if(data.schema!==1 || data.mode!==undefined) return 'setup';
        return await sameOwner(id) ? null : 'account';
      } catch {return 'read';}
    }
    async function enabled(id) {
      return (await disabledReason(id))===null;
    }
    function matches(row,receipt) {
      return row.Arbejdsdato===receipt.date && row.MailId===receipt.mailId;
    }
    async function enqueue(date,mail,revision) {
      const receipt={date,authorId:mail.authorId,mailId:mail.id,state:'NotQueued'};
      // Local reason codes apply only before a write. Never surface server text or imply a retry is safe afterwards.
      const stopped=reason=>queueOnly ? {...receipt,reason} : receipt;
      try {
        if(!uuid(mail.id)||typeof revision!=='string'||!revision) return stopped('changed');
        if(mail.format?.length>1000||mail.mentions?.length>1000) return stopped('format');
        if(today()!==date) return stopped('date');
        const reason=await disabledReason(mail.authorId);
        if(reason) return stopped(reason);
        const title="/fields/getbyinternalnameortitle('Title')?$select=EnforceUniqueValues,Indexed";
        const uniqueLists=queueOnly?[queue]:[queue,status];
        const [metadata,...titles]=await Promise.all([
          read(queue+'?$select=ListItemEntityTypeFullName'),...uniqueLists.map(base=>read(base+title))
        ]);
        for(const field of titles) {
          if(field?.EnforceUniqueValues===false || field?.Indexed===false) return stopped('setup');
          if(field?.EnforceUniqueValues!==true || field?.Indexed!==true) return stopped('read');
        }
        const type=metadata.ListItemEntityTypeFullName;
        if(type===undefined) return stopped('read');
        if(typeof type!=='string'||!/^SP\.Data\.\w+ListItem$/.test(type)) return stopped('setup');
        const token=await digest();
        if(!token) return stopped('read');
        const current=await store.getDay(date);
        const copy=current.savedMail;
        if (queueOnly && (!handoverMailIsCurrent(current,copy) || !handoverMailIsCurrent(current,mail))) return stopped('changed');
        if(current.revision!==revision || current.date!==date || current.state!=='open' || copy?.id!==mail.id || copy.authorId!==mail.authorId ||
            copy.subject!==mail.subject || copy.body!==mail.body ||
            ['format','mentions'].some(k=>JSON.stringify(copy[k]||[])!==JSON.stringify(mail[k]||[]))) return stopped('changed');
        if(!(await sameOwner(mail.authorId))) return stopped('account');
        // Reading the owner may take long enough for a second tab to edit the day.
        // The flow still checks the editor and archived mail after the queue write.
        if (queueOnly) {
          const latest=await store.getDay(date);
          if (latest.date!==date || latest.state!=='open' || latest.revision!==revision ||
              latest.savedMail?.id!==mail.id || !handoverMailIsCurrent(latest,mail)) return stopped('changed');
        }
        if(date!==today()) return stopped('date');
        receipt.id=crypto.randomUUID();
        const data=JSON.stringify({__metadata:{type},Title:receipt.id,Arbejdsdato:date,MailId:mail.id});
        receipt.state='Unknown';
        const queuedAt=Date.now();
        // Never retry on a timeout. Only a readback may establish that the request exists.
        try {
          await request({method:'POST',spStep:'handoverMail',url:queue+'/items',data,headers:{'Accept':'application/json;odata=verbose',
            'Content-Type':'application/json;odata=verbose','X-RequestDigest':token}});
        } catch { /* Response may be lost after creation. */ }
        const row=await single(queue,'Arbejdsdato,MailId,AuthorId',receipt.id);
        if(matches(row,receipt) && row.AuthorId===receipt.authorId &&
           (!queueOnly || await sameOwner(receipt.authorId))) Object.assign(receipt,{state:'Queued',queuedAt});
      } catch {
        if(receipt.state==='NotQueued') return stopped('read');
      }
      return receipt;
    }
    async function check(receipt) {
      try {
        if(!uuid(receipt.id)||!(await sameOwner(receipt.authorId))) return {...receipt,state:'Unknown'};
        const row=await single(status,'Arbejdsdato,MailId,Status',receipt.id,true);
        if(!(await sameOwner(receipt.authorId))) return {...receipt,state:'Unknown'};
        if(!row){
          // A verified queue post can precede the flow's first status row.
          const age=Date.now()-receipt.queuedAt;
          if(receipt.state==='Queued' && Number.isSafeInteger(receipt.queuedAt) && age>=0 && age<180000) return {...receipt};
          return {...receipt,state:'Unknown'};
        }
        if(matches(row,receipt) && ['Processing','Accepted','Rejected','Unknown'].includes(row.Status)) {
          return {...receipt,state:row.Status};
        }
      } catch { /* Missing status never means that Outlook accepted the mail. */ }
      return {...receipt,state:'Unknown'};
    }
    return queueOnly?{queueOnly,enabled,enqueue}:{enabled,enqueue,check};
  }
  function bindHandoverMentions(textarea,rich,search,activate,remember,status) {
    const list=document.createElement('div');
    list.id='tpHoWorkers-'+crypto.randomUUID();
    list.setAttribute('role','listbox');list.setAttribute('aria-label','Vikarer');
    list.style.cssText='position:fixed;z-index:5;box-sizing:border-box;width:min(320px,100vw - 20px);padding:5px;border:1px solid #c9d6de;background:white;border-radius:8px;box-shadow:0 6px 20px #163c5930;overflow:auto;overscroll-behavior:contain;color:#19384e;font:14px/1.4 "Segoe UI",sans-serif';
    let timer,sequence=0,hit=null,items=[],selected=0;
    function close(){
      ++sequence;clearTimeout(timer);
      if (hit) {
        hit.field.setAttribute('aria-expanded','false');
        hit.field.removeAttribute('aria-activedescendant');
        hit.field.removeAttribute('aria-controls');
      }
      list.remove();list.replaceChildren();items=[];hit=null;
    }
    function fragment(field) {
      if (document.activeElement!==field || textarea.disabled || !field.getClientRects().length || document.hidden) return;
      let node=field, offset;
      if (field===rich) {
        const s=getSelection();
        if (!rich.isContentEditable || !s.isCollapsed || !rich.contains(s.anchorNode) || s.anchorNode.nodeType!==3 ||
            s.anchorNode.parentElement.closest('a')) return;
        node=s.anchorNode;offset=s.anchorOffset;
      } else {
        if(field.selectionStart!==field.selectionEnd)return;
        offset=field.selectionStart;
      }
      const text=node===field?field.value:node.data;
      const match=text.slice(0,offset).match(/(?:^|[\s([{])@([\p{L}\p{M}’'-]{0,64})$/u);
      if (!match || /^[\p{L}\p{M}\d_@]/u.test(text.slice(offset))) return;
      const term=match[1],start=offset-term.length-1;
      if (node!==field && start===0) {
        // A formatting boundary in a mail address must not turn it into a name lookup.
        const block=node.parentElement.closest('div,p');
        const prefix=document.createRange();prefix.selectNodeContents(block && rich.contains(block)?block:rich);prefix.setEnd(node,0);
        if (node.previousSibling?.nodeName!=='BR' && /[^\s([{]$/u.test(prefix.toString())) return;
      }
      return {field,node,offset,start,term};
    }
    function current(token) {
      if (!hit || sequence!==token) return false;
      const now=fragment(hit.field);
      if (now && now.node===hit.node && now.offset===hit.offset && now.term===hit.term) return true;
      close();return false;
    }
    function select(index){
      selected=index;
      const options=list.querySelectorAll('[role=option]');
      for (const [i,row] of options.entries()) {
        row.setAttribute('aria-selected',String(index===i));
        row.style.background=index===i?'#dfedf6':'white';
      }
      const row=options[index];
      hit.field.setAttribute('aria-activedescendant',row.id);
      if (row.offsetTop < list.scrollTop) list.scrollTop=row.offsetTop;
      if (row.offsetTop+row.offsetHeight > list.scrollTop+list.clientHeight) list.scrollTop=row.offsetTop+row.offsetHeight-list.clientHeight;
    }
    function choose(index) {
      if(!current(sequence) || !items[index]) return;
      const {field,node,start,offset}=hit,{id,name}=items[index];
      const plain=field===textarea;
      const suffix=(plain?textarea.value:node.data).slice(offset);
      const space=suffix?'':'\u00a0';
      if ((plain?textarea.value:rich.innerText).length-offset+start+name.length+space.length>textarea.maxLength) {
        close();status.textContent='Notatet må højst være '+textarea.maxLength+' tegn.';return;
      }
      const link=handoverProfileLink(id,name);
      link.contentEditable='false';
      close();
      if (plain) activate();
      const source=plain?rich.firstChild:node;
      const at=document.createRange();at.setStart(source,start);at.setEnd(source,offset);
      at.deleteContents();at.insertNode(link);at.setStartAfter(link);
      if (space) {
        const gap=document.createTextNode(space);link.after(gap);at.setStart(gap,1);
      }
      at.collapse(true);rich.focus();getSelection().removeAllRanges();getSelection().addRange(at);
      remember();rich.dispatchEvent(new Event('input',{bubbles:true}));
    }
    function display(message,rows=[]) {
      const field=hit.field;
      const caret=field===rich?getSelection().getRangeAt(0).getBoundingClientRect():null;
      const rect=caret?.height?caret:field.getBoundingClientRect();
      list.replaceChildren();items=rows;
      const title=document.createElement('div');title.setAttribute('aria-live','polite');
      title.style.cssText='padding:5px 8px;color:#51697b;font-size:13px';
      title.textContent=message;list.append(title);
      for (const [index,worker] of rows.entries()){
        const row=document.createElement('div');row.setAttribute('role','option');row.id=list.id+'-'+index;
        row.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;font-weight:600;cursor:pointer;padding:9px;border-radius:5px;overflow-wrap:anywhere';
        const number=document.createElement('small');number.textContent='Nr. '+worker.number;
        number.style.cssText='font-size:13px;color:#526c7c;white-space:nowrap;font-weight:400';
        row.append(worker.name,number);
        row.addEventListener('mouseenter',()=>select(index));
        row.addEventListener('mousedown',e=>e.preventDefault());
        row.addEventListener('click',()=>choose(index));list.append(row);
      }
      if(!list.isConnected)rich.after(list);
      field.setAttribute('aria-expanded','true');field.setAttribute('aria-controls',list.id);
      const below=innerHeight-rect.bottom,above=rect.top;
      const up=below<Math.min(210,list.scrollHeight+14) && above>below;
      list.style.maxHeight=Math.min(252,Math.max(60,(up?above:below)-14))+'px';
      list.style.left=Math.max(8,Math.min(innerWidth-list.offsetWidth-8,rect.left))+'px';
      list.style.top=Math.max(4,Math.min(innerHeight-list.offsetHeight-4,up?above-list.offsetHeight-4:rect.bottom+4))+'px';
      if (rows.length) select(0);
    }
    function update(field){
      close();
      hit=fragment(field);
      if(!hit) return;
      if((hit.term.match(/\p{L}/gu)||[]).length<3) {display('Skriv mindst tre bogstaver i navnet');return;}
      const token=sequence;
      display('Søger efter vikarer …');
      timer=setTimeout(async()=>{
        if (!current(token)) return;
        try {
          const rows=await search(hit.term);
          if (!current(token)) return;
          if (!Array.isArray(rows)) throw Error();
          for(const row of rows)handoverMentionRanges(row.name,[[0,row.name.length,row.id]]);
          const prompt=rows.more?'Skriv mere for at afgrænse søgningen':
            rows.length?'Vikarer · vælg et navn':'Ingen vikarer fundet';
          display(prompt,rows);
        } catch {
          if (current(token)) display('Kunne ikke hente vikarer. Du kan skrive videre.');
        }
      },280);
    }
    for (const field of [textarea,rich]) {
      field.setAttribute('aria-autocomplete','list');field.setAttribute('aria-expanded','false');
      field.addEventListener('input',event=>event.isComposing?close():update(field));
      field.addEventListener('compositionend',()=>update(field));
      field.addEventListener('blur',close);field.addEventListener('mousedown',close);
      field.addEventListener('keydown',e=>{
        if(!hit || e.isComposing) return;
        if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();return;}
        if (items.length && ['ArrowDown','ArrowUp','Enter'].includes(e.key)) {
          e.preventDefault();e.stopPropagation();
          if (e.key==='Enter') choose(selected);
          else select((selected+(e.key==='ArrowDown'?1:-1)+items.length)%items.length);
        } else if (['Tab','End','Home','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) close();
      });
    }
    return close;
  }

  function initHandoverFormatting(textarea,mailMode=false,searchWorkers=null) {
    const label=textarea.closest('label');
    const name=label.textContent.trim();
    const rich=document.createElement('div'), bar=document.createElement('div'), toolbar=document.createElement('span'), status=document.createElement('small');
    let active=false, range=null;
    function button(name) {
      const b=document.createElement('button');b.type='button';b.textContent=name;return b;
    }
    const toggle=button('Aa');
    toggle.title='Tekstformatering';toggle.setAttribute('aria-expanded','false');
    bar.className='tpHoRow';
    toolbar.id='tpHoFormattingTools';toolbar.style.display='contents';toolbar.hidden=true;
    toolbar.setAttribute('role','group');toolbar.setAttribute('aria-label','Tekstformatering');
    toggle.setAttribute('aria-controls',toolbar.id);
    rich.hidden=true;rich.contentEditable='true';rich.setAttribute('role','textbox');
    rich.setAttribute('aria-multiline','true');rich.setAttribute('aria-label',name);
    rich.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;min-height:84px;max-height:40vh;overflow:auto;background:white;border:1px solid #87959c;border-radius:4px;padding:4px;margin:5px 0';
    status.setAttribute('aria-live','polite');
    bar.append(toggle,toolbar);label.after(rich,bar,status);

    // The browser's editing commands retain native text selection and undo. Only this allowlist is serialized.
    const blue='#174c85', yellow='#fff2a8';
    const isBlue=c=>['#174c85','rgb(23,76,133)'].includes(String(c).toLowerCase().replace(/\s/g,''));
    const isYellow=c=>['#fff2a8','rgb(255,242,168)'].includes(String(c).toLowerCase().replace(/\s/g,''));
    const isRed=c=>['#962b2b','rgb(150,43,43)'].includes(String(c).toLowerCase().replace(/\s/g,''));
    const commands=[
      {label:'Fed',cmd:'bold'}, {label:'Kursiv',cmd:'italic'},
      {label:'Blå tekst',cmd:'foreColor',on:blue,off:'#202b31',matches:isBlue},
      {label:'Gul fremhævning',cmd:'hiliteColor',state:'backColor',on:yellow,off:'transparent',matches:isYellow}
    ];
    if (mailMode) commands.push({label:'Understreg',cmd:'underline'},
      {label:'Rød tekst',cmd:'foreColor',on:'#962b2b',off:'#202b31',matches:isRed});
    function pressed(c) {
      return c.matches?c.matches(document.queryCommandValue(c.state || c.cmd)):document.queryCommandState(c.cmd);
    }
    function remember() {
      const s=window.getSelection();
      if (!s?.rangeCount || !rich.contains(s.anchorNode) || !rich.contains(s.focusNode)) return;
      range=s.getRangeAt(0).cloneRange();
      for (const c of commands) c.button.setAttribute('aria-pressed',String(pressed(c)));
    }
    function restore() {
      rich.focus();
      if (!range || !rich.contains(range.commonAncestorContainer)) {
        range=document.createRange();range.selectNodeContents(rich);range.collapse(false);
      }
      const s=window.getSelection();s.removeAllRanges();s.addRange(range);
    }
    function apply(c) {
      if (textarea.disabled || !active) return;
      restore();
      document.execCommand(c.cmd,false,c.matches?(pressed(c)?c.off:c.on):null);
      remember();
    }
    for (const c of commands) {
      c.button=button(c.label);c.button.setAttribute('aria-pressed','false');
      if (c.cmd==='bold') c.button.style.fontWeight='700';
      if (c.cmd==='italic') c.button.style.fontStyle='italic';
      c.button.addEventListener('mousedown',e=>{remember();e.preventDefault();});
      c.button.addEventListener('click',()=>apply(c));toolbar.append(c.button);
    }
    function focus() {if (active) rich.focus();else textarea.focus();}
    function activate(){
      if (!active) {
        const from=textarea.selectionStart,to=textarea.selectionEnd;
        const initial=document.createTextNode(textarea.value);rich.replaceChildren(initial);
        range=document.createRange();range.setStart(initial,from);range.setEnd(initial,to);
        active=true;textarea.required=false;textarea.hidden=true;rich.hidden=false;
      }
    }
    toggle.addEventListener('click',()=>{
      activate();
      toolbar.hidden=!toolbar.hidden;toggle.setAttribute('aria-expanded',String(!toolbar.hidden));restore();
    });
    label.addEventListener('click',event=>{if(active){event.preventDefault();focus();}});
    for (const type of ['keyup','mouseup','input','focusout']) rich.addEventListener(type,remember);
    rich.addEventListener('keydown',e=>{
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && ['b','i'].includes(e.key.toLowerCase())) {
        e.preventDefault();remember();apply(commands[e.key.toLowerCase()==='b'?0:1]);
      }
    });
    function insertPlain(event, transfer) {
      event.preventDefault();
      if (textarea.disabled || !transfer) return;
      const text=transfer.getData('text/plain').replace(/\r\n?/g,'\n');
      if (!text) return;
      if (event.type==='drop' && document.caretRangeFromPoint) {
        const target=document.caretRangeFromPoint(event.clientX,event.clientY);
        if (target && rich.contains(target.startContainer)) range=target;
      } else remember();
      restore();
      if (rich.innerText.length-window.getSelection().toString().length+text.length>textarea.maxLength) {
        status.textContent='Notatet må højst være '+textarea.maxLength+' tegn.';return;
      }
      document.execCommand('insertText',false,text);remember();
    }
    rich.addEventListener('paste',e=>insertPlain(e,e.clipboardData));
    rich.addEventListener('dragover',e=>e.preventDefault());
    rich.addEventListener('drop',e=>insertPlain(e,e.dataTransfer));
    rich.addEventListener('input',()=>{status.textContent='';});

    const closeSearch=searchWorkers?bindHandoverMentions(textarea,rich,searchWorkers,activate,remember,status):null;
    const restoredLinks=new WeakSet();
    function loadNote({text,format,mentions}) {
      const styles=format===undefined?[]:handoverFormatRanges(text,format);
      const profiles=mentions===undefined?[]:handoverMentionRanges(text,mentions);
      closeSearch?.();
      status.textContent='';
      if (!active && !styles.length && !profiles.length) {textarea.value=text;return;}
      // Walk both ordered sets of UTF-16 ranges. A style may start outside a
      // profile and end inside it, but a single profile must stay one link.
      const fragment=document.createDocumentFragment();
      let cursor=0,index=0;
      function appendUntil(target,end) {
        while (cursor<end) {
          const run=styles[index];
          if (!run || cursor<run[0]) {
            const stop=run?Math.min(end,run[0]):end;
            target.append(text.slice(cursor,stop));cursor=stop;
          } else {
            const span=document.createElement('span'),mask=run[2],stop=Math.min(end,run[1]);
            if (mask&1) span.style.fontWeight='bold';
            if (mask&2) span.style.fontStyle='italic';
            if (mask&4) span.style.color=blue;
            if (mask&8) span.style.backgroundColor=yellow;
            span.textContent=text.slice(cursor,stop);target.append(span);cursor=stop;
            if (stop===run[1]) index++;
          }
        }
      }
      for (const [from,to,id] of profiles) {
        appendUntil(fragment,from);
        const link=handoverProfileLink(id,text.slice(from,to));
        link.replaceChildren();restoredLinks.add(link);
        appendUntil(link,to);fragment.append(link);
      }
      appendUntil(fragment,text.length);
      activate();rich.replaceChildren(fragment);range=null;restore();
    }
    function value() {
      if (!active) return {text:textarea.value.trim()};
      let raw='';const ranges=[],profiles=[];
      function emit(value,mask) {
        if (!value) return;
        const start=raw.length;raw+=value;
        if (!mask) return;
        const previous=ranges[ranges.length-1];
        if (previous && previous[1]===start && previous[2]===mask) previous[1]=raw.length;
        else ranges.push([start,raw.length,mask]);
      }
      function visit(parent,mask) {
        let lastBlock=false,first=true;
        for (const n of parent.childNodes) {
          if (n.nodeType===3 && !n.length) continue;
          const block=n.nodeName==='DIV' || n.nodeName==='P';
          // A preceding inline BR or literal newline already starts the next block's line.
          // Adjacent blocks still need a separator, including intentionally empty paragraphs.
          if (!first && (lastBlock || (block && !raw.endsWith('\n')))) emit('\n',0);
          first=false;lastBlock=block;
          if (n.nodeType===3) {emit(n.data.replace(/\u00a0/g,' '),mask);continue;}
          if (n.nodeType!==1) continue;
          if (n.nodeName==='BR') {if(parent.childNodes.length!==1) emit('\n',0);continue;}
          // A restored link's blue italic presentation is separate from the
          // original formatting, which is represented by its child spans.
          const style=restoredLinks.has(n)?{}:n.style;let m=mask;
          if (n.matches('b,strong')) m|=1;
          if (n.matches('i,em')) m|=2;
          if (style.fontWeight) m=style.fontWeight==='bold'||Number(style.fontWeight)>=600?m|1:m&~1;
          if (style.fontStyle) m=style.fontStyle==='italic'?m|2:m&~2;
          const color=style.color || (n.nodeName==='FONT' && n.getAttribute('color'));
          if (color) m=(m&~36)|(isBlue(color)?4:mailMode&&isRed(color)?32:0);
          if (mailMode && (n.matches('u') || style.textDecorationLine==='underline')) m|=16;
          if (style.backgroundColor) m=isYellow(style.backgroundColor)?m|8:m&~8;
          const start=raw.length;
          visit(n,m);
          if (n.nodeName==='A' && n.dataset.workerId && n.dataset.workerName===raw.slice(start)) {
            const id=n.dataset.workerId;
            try {
              if (n.href===handoverProfileLink(id,n.dataset.workerName).href) profiles.push([start,raw.length,id]);
            } catch { /* An altered marker becomes plain text. */ }
          }
        }
      }
      visit(rich,0);
      const text=raw.trim();
      if (text.length>textarea.maxLength) {
        status.textContent='Notatet må højst være '+textarea.maxLength+' tegn.';focus();return null;
      }
      const from=raw.length-raw.trimStart().length,to=from+text.length;
      const format=ranges.filter(([a,b])=>a<to && b>from)
        .map(([a,b,mask])=>[Math.max(a,from)-from,Math.min(b,to)-from,mask]);
      const value=format.length?{text,format}:{text};
      if (profiles.length) {
        const mentions=profiles.map(([a,b,id])=>[a-from,b-from,id]);
        try {value.mentions=handoverMentionRanges(text,mentions);}
        catch {status.textContent='Kontrollér vikarnavnene, og prøv igen.';return null;}
      }
      return value;
    }
    if (mailMode) {
      for (const [name,command] of [['Fortryd','undo'],['Gentag','redo'],['• Punkt','insertText'],['Fjern formatering','removeFormat']]) {
        const tool=button(name);
        tool.addEventListener('mousedown',e=>{remember();e.preventDefault();});
        tool.addEventListener('click',()=>{
          if (textarea.disabled) return;
          restore();document.execCommand(command,false,command==='insertText'?'• ':null);remember();
        });
        toolbar.append(tool);
      }
      bar.classList.add('tpHoTools');
      const icons={'Fortryd':'↶','Gentag':'↷','Fed':'F','Kursiv':'K','Understreg':'U','Rød tekst':'A','• Punkt':'☷','Fjern formatering':'Tₓ'};
      for (const [label,icon] of Object.entries(icons)) {
        const tool=Array.from(toolbar.children).find(n=>n.textContent===label);
        tool.title=label==='• Punkt'?'Punktliste':label;tool.setAttribute('aria-label',tool.title);
        tool.textContent=icon;toolbar.append(tool);
        if (label==='Understreg') tool.style.textDecoration='underline';
        if (label==='Rød tekst') {tool.style.color='#b12433';tool.style.fontWeight='bold';}
        if (label==='Gentag') {tool.style.marginRight='10px';tool.style.borderRight='1px solid #c8d6df';}
      }
      for (const c of commands) if (c.matches && c.on!=='#962b2b') c.button.hidden=true;
      toggle.click();toggle.hidden=true;label.hidden=true;
      rich.className='tpHoMail tpHoRich';
      bar.before(status);rich.before(bar);
    }
    return {rich,bar,status,value,focus,loadNote,setDisabled(disabled){
      if (disabled) closeSearch?.();
      rich.contentEditable=String(!disabled);
      if (mailMode) textarea.disabled=disabled;
    }};
  }

  // This personal indicator never writes to the shared handover or touches Set.
  function initHandoverBadge(button,{store,today}) {
    const key='tpHandoverBadgeV1', signal=key+'Changed', interval=60000;
    const badge=document.createElement('span');
    badge.id='tpHandoverBadge';
    badge.setAttribute('aria-hidden','true');
    badge.style.cssText='position:absolute;top:-8px;right:-5px;pointer-events:none;box-sizing:border-box;'+
      'min-width:16px;height:16px;padding:0 3px;border-radius:10px;background:#c92132;color:#fff;'+
      'box-shadow:0 0 0 1px #fff;font:700 11px/16px "Segoe UI",Arial,sans-serif;text-align:center';
    button.style.position='relative';
    button.style.overflow='visible';
    const bell=document.createElement('span');
    bell.id='tpHandoverReminder';
    bell.setAttribute('aria-hidden','true');
    bell.style.cssText='position:absolute;bottom:-5px;left:-5px;pointer-events:none;box-sizing:border-box;'+
      'width:15px;height:15px;padding:2px;border-radius:50%;background:#ffbf40;box-shadow:0 0 0 1px #fff;line-height:0';
    const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
    icon.setAttribute('viewBox','0 0 24 24');
    icon.setAttribute('width','11');icon.setAttribute('height','11');
    const path=document.createElementNS(icon.namespaceURI,'path');
    path.setAttribute('fill','#593200');
    path.setAttribute('d','M10 3a2 2 0 1 1 4 0v.4a7 7 0 0 1 5 6.7V14l2 3v1H3v-1l2-3v-3.9a7 7 0 0 1 5-6.7zM9 20h6a3 3 0 0 1-6 0');
    icon.append(path);bell.append(icon);
    button.append(badge,bell);
    let busy=null,version=0,backoff=0,retryAt=0,verified=null;
    let lastBadgeIdentity=null;
    let active=null,staleDisplay=false,nextDue=Infinity;

    // One daily snapshot in the userscript's private storage. Only an opaque
    // change signal crosses the site's storage event, never names or note text.
    function read() {
      const row=GM_getValue(key,null);
      if (!row || row.date!==today() || !Number.isSafeInteger(row.userId) || row.userId<=0 ||
        !Array.isArray(row.ids) || !Array.isArray(row.pending) || !Number.isFinite(row.at)) return null;
      if (row.reminders!==undefined && (!Array.isArray(row.reminders)||!row.reminders.every(Number.isFinite))) {
        return {...row,reminders:undefined,token:null,at:0};
      }
      return row;
    }
    function paint(row,stale=false) {
      active=row;staleDisplay=stale;
      const now=Date.now();
      nextDue=Infinity;
      let due=0;
      for (const at of row?.reminders||[]) {
        if (at<=now) due++;
        else nextDue=Math.min(nextDue,at);
      }
      bell.hidden=!due;
      const count=row?.pending.length || 0;
      const title='Overlevering'+(count?' · '+count+(count===1?' ny hændelse':' nye hændelser'):'')+
        (due?' · '+due+(due===1?' påmindelse':' påmindelser')+' nu':'')+
        (stale?' · Kunne ikke opdatere':'');
      badge.hidden=!count;
      badge.textContent=count>99?'99+':count?String(count):'';
      button.title=title;
      button.setAttribute('aria-label',title);
    }
    function publish(row) {
      GM_setValue(key,row);
      verified=row.blocked?null:row.userId;
      paint(row.blocked?null:row,!!row.blocked);
      try { localStorage.setItem(signal,row.stamp); } catch {}
    }
    function denied() {
      verified=null;
      paint(null,true);
      try {
        const row=read();
        if (row && !row.blocked) publish({...row,blocked:true,stamp:crypto.randomUUID(),at:0});
      } catch {}
    }
    function sameObservation(stamp) {
      const current=capture();
      if (current) return current.stamp===stamp;
      // An unreadable store is not evidence that a different tab took over.
      verified=null;
      paint(null,true);
      return false;
    }
    const identity=()=>store.getCurrentUser({badge:true});
    async function sync(checkUser=identity) {
      const ticket=version;
      let row;
      try {
        row=read();
        if (row?.blocked) {verified=null;paint(null,true);return;}
        if (!row?.pending.length && !row?.reminders?.length) {paint(null);return;}
        if (row.userId!==verified) {
          paint(null);
          if (document.hidden) return;
          const user=await checkUser();
          if (ticket!==version || row.stamp!==read()?.stamp) return;
          verified=user.id;
        }
        paint(verified===row.userId?row:null);
      } catch(error) {
        if (ticket!==version || !sameObservation(row?.stamp)) return;
        if (error?.code==='HANDOVER_ACCESS') denied();
        else paint(null,true);
      }
    }

    // Only the routine check of an already verified, recent indicator can
    // yield. Keep its original minute as the basis for the next check.
    async function yieldToSlowRead(start,current,stamp) {
      for (let step=0;step<3;step++) {
        const remaining=750-(Date.now()-start);
        if (remaining<=0) break;
        await new Promise(resolve=>setTimeout(resolve,Math.min(250,remaining)));
        const elapsed=Date.now()-start;
        if (!current() || elapsed<0 || elapsed>=10000 || stamp!==read()?.stamp) {
          diagnostics.badgeDelay?.('cancelled',Math.max(0,elapsed));
          return false;
        }
        if (!diagnostics.slowAutomaticRead()) {
          diagnostics.badgeDelay?.('released',elapsed);
          return true;
        }
      }
      diagnostics.badgeDelay?.('limit',Date.now()-start);
      return true;
    }

    async function poll(checkUser=identity,routine=false) {
      if (busy || document.hidden || !button.isConnected || button.getAttribute('aria-expanded')==='true') return;
      const start=Date.now(),date=today(),leader=getLeadershipGeneration();
      if (!leader || start<retryAt) return;
      const ticket=version, request={waiting:false};
      const current=()=>busy===request && ticket===version && date===today() && isCurrentLeadership(leader)
        && button.isConnected && !document.hidden && button.getAttribute('aria-expanded')==='false';
      busy=request;
      let previous;
      try {
        previous=read();
        if (!previous) paint(null);
        if (previous && start>=previous.at && start-previous.at<interval) return;
        // A fresh cache written by another tab cannot refresh this tab's
        // identity or vouch for a new leader after a handover.
        if (routine && previous && !previous.blocked && verified===previous.userId && !backoff && !staleDisplay &&
            lastBadgeIdentity?.leader===leader && lastBadgeIdentity.userId===verified &&
            start>=lastBadgeIdentity.at && start-lastBadgeIdentity.at<90000 &&
            start-previous.at>=interval && start-previous.at<90000 &&
            typeof diagnostics!=='undefined' && diagnostics.slowAutomaticRead?.()) {
          request.waiting=true;
          if (!await yieldToSlowRead(start,current,previous.stamp) || !current()) return;
          request.waiting=false;
        }
        const {id:userId}=await checkUser();
        if (!current() || previous?.stamp!==read()?.stamp) return;
        verified=userId;
        lastBadgeIdentity={userId,leader,at:Date.now()};
        const prior=previous?.userId===userId?previous:null;
        if (!prior) paint(null);
        const snapshot=await store.getNoteActivity(date,userId,prior?.reminders?prior.token:null,true);
        if (!current() || read()?.stamp!==previous?.stamp) return;
        const known=new Set(prior?.ids),pending=new Set(prior?.pending);
        const ids=snapshot.unchanged?prior.ids:[...new Set([...known,...snapshot.ids,...(snapshot.finishedIds||[])])];
        const reminders=snapshot.unchanged?prior.reminders:times(snapshot.reminders.map(r=>r.at));
        publish({date,userId,at:start,stamp:crypto.randomUUID(),token:snapshot.token,ids,
          reminders,pending:snapshot.unchanged?prior.pending:
            prior?snapshot.ids.filter(id=>!known.has(id)||pending.has(id)):[]});
        retryAt=backoff=0;
      } catch(error) {
        if (!current() || !sameObservation(previous?.stamp)) return;
        backoff=Math.min(300000,backoff?backoff*2:interval);
        retryAt=start+backoff;
        if (error?.code==='HANDOVER_ACCESS') denied();
        else {
          try { const row=read();paint(row?.userId===verified&&!row.blocked?row:null,true); }
          catch { paint(null,true); }
        }
      } finally {if (busy===request) busy=null;}
    }

    // Keep only sorted deadlines in the private cache, never a task, author or note body.
    function times(values) {
      const deadlines=values.map(value=>Date.parse(value));
      if (!deadlines.every(Number.isFinite)) throw Error('Ugyldig påmindelse');
      return deadlines.sort((a,b)=>a-b);
    }
    // Called with the account verified for this view, before displayed() consumes pending IDs.
    function newIds(day,userId) {
      try {
        if (document.hidden || day.date!==today() || !Number.isSafeInteger(userId)) return new Set();
        const prior=read();
        if (!prior || prior.blocked || prior.userId!==userId) return new Set();
        const known=new Set(prior.ids),pending=new Set(prior.pending);
        return new Set(day.notes.filter(n=>!n.replyTo && !n.task?.finishedAt && n.authorId!==userId &&
          (!n.carryFrom || n.carryFrom===day.date) && (!known.has(n.id)||pending.has(n.id))).map(n=>n.id));
      } catch {return new Set();}
    }
    // Capture before the day read. A cached render is not a new observation
    // and may never overwrite a later reminder, receipt or access denial.
    function capture() {
      try { return {stamp:read()?.stamp,version}; } catch {return null;}
    }
    async function displayed(day,account,observation=capture()) {
      if (!observation || observation.used || day.date!==today() || document.hidden) return;
      observation.used=true;
      const ticket=version;
      const date=day.date;
      const shown=day.notes.filter(n=>!n.replyTo && (!n.carryFrom || n.carryFrom===date)).map(n=>n.id);
      try {
        const previous=read();
        if (observation.stamp!==previous?.stamp) return;
        const {id:userId}=account && ticket===observation.version ? account : await identity();
        if (ticket!==version || today()!==date || document.hidden || read()?.stamp!==previous?.stamp ||
          (account && account.id!==userId) || !Number.isSafeInteger(userId) || userId<=0) return;
        const prior=previous?.userId===userId?previous:null;
        const visible=new Set(shown);
        const pending=prior?prior.pending.filter(id=>!visible.has(id)):[];
        // An older render cannot clear an event another tab has just discovered.
        const ids=Array.from(new Set([...(prior?.ids||[]),...shown]));
        const reminders=times(day.notes.filter(n=>!n.replyTo && !n.task?.finishedAt && n.task?.remindAt).map(n=>n.task.remindAt));
        // A late rendering in a second tab must not pin stale deadlines to a newer server token.
        const token=JSON.stringify(reminders)===JSON.stringify(prior?.reminders)?prior.token:null;
        ++version;
        publish({date,userId,ids,pending,reminders,token,at:Date.now(),stamp:crypto.randomUUID()});
        retryAt=backoff=0;
      } catch(error) {
        if (ticket===version && error?.code==='HANDOVER_ACCESS' && sameObservation(observation.stamp)) denied();
      }
    }

    addEventListener('storage',event=>{
      if (event.key===signal) {
        ++version;
        sync();
        // Tampermonkey may refresh the private cache just after the storage event.
        try { if (read()?.stamp!==event.newValue) setTimeout(sync,250); } catch {}
      }
    });
    // A real open or resume takes priority, even if the user closes the
    // panel or hides the page again before the next 250 ms check.
    function cancelDelay() { if (busy?.waiting) busy=null; }
    button.addEventListener('click',cancelDelay,true);
    document.addEventListener('visibilitychange',()=>{
      cancelDelay();
      // Followers never poll. Recheck the account before restoring cached signals on return.
      ++version;
      verified=null;
      lastBadgeIdentity=null;
      paint(null);
      if (document.hidden) return;
      let request;
      const checkUser=()=>request??=identity();
      sync(checkUser);poll(checkUser);
    });
    sync();
    function tick() {
      if (active && active.date!==today()) paint(null);
      if (active && Date.now()>=nextDue) paint(active,staleDisplay);
      poll(identity,true);
    }
    setTimeout(()=>{tick();setInterval(tick,10000);},2000);
    return {displayed,newIds,capture};
  }
  function initHandoverPanel(button, {store, today, getMail, getDailyArchiveUrl, searchWorkers, sender, badge}) {
    if (!button || button.dataset.tpHandoverBound) return;
    button.dataset.tpHandoverBound = '1';
    button.setAttribute('aria-haspopup','dialog');
    button.setAttribute('aria-controls','tpHandoverPanel');
    button.setAttribute('aria-expanded','false');
    const dock = button.closest('#tpPanel') || button;
    const el = (tag, text, cls) => {
      const node = document.createElement(tag);
      if (text !== undefined) node.textContent = text;
      if (cls) node.className = cls;
      return node;
    };
    const action = (label, handler) => {
      const node = el('button',label);
      node.type = 'button';
      node.addEventListener('click',handler);
      return node;
    };
    const popup = el('section');
    popup.id = 'tpHandoverPanel';
    popup.setAttribute('role','dialog');
    popup.setAttribute('aria-label','Overlevering');
    popup.hidden = true;
    const css = el('style');
    css.textContent = `
      #tpHandoverPanel[hidden],#tpHandoverPanel [hidden]{display:none!important}
      #tpHandoverPanel{
        --ink:#163249;--blue:#12547a;--muted:#52697b;--stroke:#dbe4ea;--gold:#dda929;
        position:fixed;z-index:2147483646;display:flex;flex-direction:column;overflow:hidden;
        box-sizing:border-box;width:min(530px,100vw - 16px);min-height:0;
        color:var(--ink);background:white;border:1px solid #d5dfe6;border-radius:11px;
        box-shadow:0 6px 26px #203c5026;font:15px/1.45 "Segoe UI",Arial,sans-serif;
        text-align:left;overflow-wrap:anywhere;overscroll-behavior:contain;
        & *{box-sizing:border-box;font-family:inherit}
        & h3,& p{margin:0;color:inherit;font-size:inherit;line-height:inherit}
        & p{white-space:pre-wrap}
        & small{font-size:13px;color:var(--muted)}
        & button,& input,& textarea{font:inherit;color:inherit;height:auto;float:none;margin:0;box-shadow:none}
        & button,& input[type=date]{background:white;border:1px solid #c9d6de;border-radius:6px;min-height:34px;padding:5px 11px;font-size:14px;cursor:pointer;color:var(--blue);font-weight:550}
        & button:hover{background:#e8f3fa}
        & button:disabled{opacity:.55;cursor:default}
        & .tpHoPrimary{color:white;background:var(--blue);border-color:var(--blue)}
        & .tpHoPrimary:hover{background:#0b4060}
        & :focus-visible{outline:2px solid #2886bd;outline-offset:1px}
        & .tpHoRow{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:7px 0}
        & form>small:first-child{display:block;margin-bottom:5px}
        & .tpHoRow label{display:inline-flex;align-items:center;gap:5px}
        & input[type=checkbox]{width:auto;margin:0}
        & .tpHoNav{padding:0 19px;display:flex;align-items:center;gap:20px;border-bottom:1px solid var(--stroke)}
        & .tpHoNav button{background:transparent;border:0;border-bottom:3px solid transparent;border-radius:0;color:var(--muted);padding:15px 0 11px;font-size:15px}
        & .tpHoNav button[aria-pressed=true]{color:var(--blue);border-bottom-color:var(--blue);font-weight:700}
        & .tpHoNav button:last-child{margin-left:auto;font-size:20px;padding:4px}
        & [role=status]:not(:empty){padding:8px 18px;font-size:14px;background:#edf5fa;color:#164e72}
        & .tpHoContent,& .tpHoSide{display:flex;flex-direction:column;min-height:0;padding:16px 18px 12px}
        & .tpHoContent>*,& .tpHoSide>*{flex-shrink:0}
        & .tpHoContent>.tpHoEvents,& .tpHoSide>.tpHoEvents,& .tpHoContent>.tpHoMail,&:not(.tpHoWide) .tpHoContent>form:not(.tpHoRow){
          min-height:0;flex-shrink:1;overflow:auto;overscroll-behavior:contain;scrollbar-color:#b9c9d4 transparent;scrollbar-width:thin}
        & .tpHoEvents{margin:0 -8px;padding:0 8px}
        & .tpHoEvents:focus-visible,& .tpHoRich:focus-visible{outline-offset:-3px}
        & .tpHoDate{font-size:21px;letter-spacing:-.5px}
        & .tpHoDate:first-letter{text-transform:uppercase}
        & .tpHoActions{margin:14px 0 16px}
        & .tpHoActions button{min-height:36px}
        & .tpHoFilters{gap:6px;margin:0 0 13px}
        & .tpHoFilters button,& .tpHoWeek button{border:0;background:#f1f5f8;font-size:13px;padding:4px 9px;min-height:29px;font-weight:500}
        & .tpHoFilters button[aria-pressed=true],& .tpHoWeek button[aria-pressed=true],& .tpHoTools button[aria-pressed=true]{background:#dfedf6;color:#124c71;font-weight:650}
        & .tpHoEvents>h3{display:flex;align-items:center;gap:9px;font-weight:650;font-size:14px;padding:11px 1px 9px}
        & .tpHoEvents>h3:after{content:'';height:1px;background:var(--stroke);flex:1}
        & .tpHoEvents>h3 span{color:var(--muted);font-weight:500}
        & article{position:relative;padding:11px 13px 10px;margin-bottom:8px;border:1px solid var(--stroke);border-radius:7px;overflow-wrap:anywhere}
        & article.tpHoCarry{background:#fff9e6;border-color:#efdfac;border-left:4px solid var(--gold);padding-left:10px}
        & .tpHoMeta{display:flex;align-items:center;gap:4px 9px;flex-wrap:wrap;padding-right:24px;color:var(--muted);font-size:13px;line-height:1.55}
        & .tpHoMeta b{color:#253f53;font-weight:650}
        & .tpHoCarry:not(.tpHoUrgent)>.tpHoMeta b{color:#694910}
        & article p{margin:6px 0 7px;line-height:1.42;color:#1b3345}
        & .tpHoDelete{position:absolute;right:4px;top:3px;font-size:20px;color:#61717b;min-height:30px;width:30px;padding:0;border:0;background:transparent}
        & .tpHoEdit{position:absolute;right:35px;top:3px;font-size:17px;color:var(--blue);min-height:30px;width:30px;padding:0;border:0;background:transparent}
        & article:has(>.tpHoEdit)>.tpHoMeta{padding-right:54px}
        & article article:has(>.tpHoDelete)>.tpHoMeta{padding-right:35px}
        & article article:has(>.tpHoEdit)>.tpHoMeta{padding-right:66px}
        & article article>.tpHoEdit,& article article>.tpHoDelete{top:-3px}
        & .tpHoCarryActions{gap:4px 8px;margin:0}
        & .tpHoCarryActions button{font-size:13px;min-height:29px;padding:3px 7px}
        & .tpHoCarryActions .tpHoFlat{padding:3px 1px;background:transparent;border:0}
        & .tpHoCarryActions .tpHoFlat:hover{text-decoration:underline}
        & .tpHoFollow{margin-left:auto}
        & .tpHoNew{display:inline-block;background:#dff1ff;color:#075489;font-size:12px;font-weight:650;border-radius:4px;padding:1px 6px}
        & .tpHoTask{display:flex;align-items:center;gap:4px 10px;flex-wrap:wrap;margin:6px 0;font-size:13px;font-weight:600;color:#1b6380}
        & .tpHoTask .tpHoDeadline{color:#785006;font-weight:550}
        & .tpHoTask .tpHoDue,& .tpHoFilters .tpHoDue{background:#ffedc5;color:#754002;font-weight:650;border-radius:5px;padding:3px 7px}
        & article.tpHoDone{background:#f4faf7;border-color:#cfe4d9;border-left:3px solid #599c80}
        & article.tpHoDone>.tpHoTask,& .tpHoCarryActions .tpHoFinish{color:#176247}
        & .tpHoCarryActions .tpHoBell{display:inline-flex;align-items:center;gap:4px;justify-content:center;min-width:28px}
        & .tpHoBell svg{width:16px;height:16px;flex:none;pointer-events:none}
        & .tpHoBell[aria-expanded=true]{background:#e2eef6}
        & article>.tpHoReminder{padding:10px 0 2px}
        & .tpHoReminder label{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;font-size:14px}
        & .tpHoReminder input{min-width:0;width:212px;max-width:100%;border:1px solid #b6c8d4;border-radius:5px;padding:5px;font:14px "Segoe UI",sans-serif;background:white}
        & .tpHoReminder .tpHoRow{gap:6px}
        & .tpHoReminder button{font-size:13px;padding:4px 7px}
        & .tpHoReminder [role=alert]{color:#932434}
        & article>form{margin-top:10px;padding:10px 0 0;background:transparent;border-top:1px solid var(--stroke);border-radius:0}
        & article>form>label{font-weight:600}
        & article>form textarea{font-weight:400;background:white}
        & article>form>.tpHoRow:last-child{margin-bottom:0}
        & .tpHoHead>div{flex:1;min-width:0}
        & .tpHoHead .tpHoMailClose{border:0;color:#526c7c;min-width:34px;padding:0 6px;font-size:22px;line-height:1.2}
        & .tpHoMark{color:var(--muted)}
        & .tpHoChecked:disabled{color:#21654d;opacity:1;border:0;background:transparent}
        & .tpHoChecked:before{content:'✓ '}
        & article article{border:0;border-left:2px solid #b9c9d5;border-radius:0;padding:0 0 0 10px;margin:9px 0 6px;font-size:14px}
        & article article p{margin:3px 0}
        & article.tpHoUrgent{border-left:4px solid #bb2d36;padding-left:10px}
        & article.tpHoUrgent>p,& .tpHoImportant{color:#8e202d;font-weight:600}
        & .tpHoMeta .tpHoImportant,& .tpHoPriority:before{background:#b12433;color:white;border-radius:4px;padding:2px 7px;font-size:12px;display:inline-block;font-weight:650}
        & form{padding:12px;background:#edf5fa;border-radius:7px;font-size:14px}
        & textarea{display:block;width:100%;margin:7px 0;resize:vertical;border:1px solid #adc1cf;border-radius:5px;padding:8px;min-height:84px}
        & dialog{width:min(360px,100vw - 24px);max-height:80vh;overflow:auto;padding:16px;border:1px solid #bdc8ce;border-radius:8px;color:var(--ink)}
        & dialog::backdrop{background:#17242d55}
        & dialog blockquote{margin:8px 0;padding-left:8px;border-left:2px solid #bdc8ce;white-space:pre-wrap;overflow-wrap:anywhere;max-height:35vh;overflow:auto}
        & .tpHoArchiveDate{display:flex;align-items:baseline;justify-content:space-between;gap:6px;flex-wrap:wrap;width:100%;margin-top:5px;text-align:left}
        & a{color:var(--blue);font-size:14px}
        & .tpHoWeek{margin:12px 0;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}
        & .tpHoWeek button{border:1px solid transparent;padding:7px 0}
        & .tpHoWeek b{display:block;font-size:16px}
        & .tpHoWeek button[aria-pressed=true]{border-color:#397eaa}
        & .tpHoDates,& .tpHoArrows,& .tpHoHead,& .tpHoFoot{justify-content:space-between}
        & .tpHoDates{background:transparent;padding:0;margin:0}
        & .tpHoDates h3,& .tpHoHead h3{font-size:18px}
        & .tpHoArrows{margin:0 0 12px;flex-wrap:nowrap}
        & .tpHoArrows button{font-size:20px;padding:0 10px}
        & .tpHoArrows h3{font-size:16px;letter-spacing:0;text-align:center}
        & .tpHoMail{margin-top:10px;border-top:1px solid var(--stroke);padding-top:10px}
        & .tpHoMail>h3{margin:0 0 8px}
        & .tpHoSide,& .tpHoExpand{display:none}
        & .tpHoHead small{display:block}
        & .tpHoFoot small{margin-right:auto}
        & .tpHoFoot:has(.tpHoSendButtons){container-type:inline-size;flex-wrap:nowrap;justify-content:flex-end}
        & .tpHoFoot .tpHoSendButtons{display:grid;grid-template-columns:1fr 1.1fr 1.35fr;width:min(100%,480px);align-items:stretch}
        & .tpHoSendButtons button{min-width:0;padding:5px 6px;line-height:1.2;overflow-wrap:anywhere}
        & .tpHoSendButtons .tpHoQueued:disabled{background:#e5f5ec;color:#125637;border-color:#94c9ae;opacity:1}
        @container (max-width:660px){& .tpHoFoot:has(.tpHoSendButtons)>small{display:none}}
        @container (max-width:455px){
          & .tpHoFoot .tpHoSendButtons{gap:4px;grid-template-columns:1fr 1.15fr 1.25fr}
          & .tpHoSendButtons button{padding:4px 2px;font-size:13px;min-height:44px}
        }
        & .tpHoBottom{background:#fff;margin-top:auto}
        & .tpHoCompact .tpHoBottom{position:sticky;bottom:0;z-index:2}
        & .tpHoFeedback{max-height:min(40vh,252px);overflow:auto;overscroll-behavior:contain}
        & .tpHoFeedback>*:not(:empty){border-left:4px solid #2279a6;background:#edf6fb;color:#144764;
          margin:0;padding:9px 16px;font-size:15px;line-height:1.45;font-weight:550}
        & .tpHoFeedback>[role=status]:not(:empty){padding:9px 16px;font-size:15px;color:#144764;background:#edf6fb}
        & .tpHoFeedback>:empty:not([role=status]){display:none}
        & .tpHoFeedback>small:not(:empty){display:block}
        & .tpHoFeedback .tpHoRow small{font-size:15px;color:inherit;font-weight:inherit}
        & .tpHoFeedback .tpHoNotice small{flex:1 1 300px}
        & .tpHoFeedback .tpHoNotice:has(button+button) small{flex-basis:100%}
        & .tpHoFeedback>.tpHoNotice:not(:empty),& .tpHoFeedback>[data-tone=warning]:not(:empty){
          border-color:#c58513;background:#fff6df;color:#674209}
        & .tpHoFeedback>[data-tone=success]:not(:empty){
          border-color:#227351;background:#eaf7ef;color:#135238}
        & .tpHoFeedback>small:not(:empty),& .tpHoFeedback>[data-tone=error]:not(:empty){
          border-color:#bc303e;background:#fff0f1;color:#8a1f2b}
        & .tpHoFeedback button{font-size:14px}
        & .tpHoPrior p{max-height:50vh;overflow:auto;margin:12px 0}
        & .tpHoDispatch small{flex:1;min-width:120px}
        & .tpHoDispatch button{min-height:28px;padding:2px 8px}
        &.tpHoWide{width:min(940px,100vw - 16px)}
        &.tpHoWide .tpHoContent{padding:0}
        &.tpHoWide .tpHoContent>form,&.tpHoWide .tpHoContent>p{margin:6px 18px}
        & .tpHoHead,& .tpHoSubject{padding:14px 20px;margin:0;border-bottom:1px solid var(--stroke)}
        & .tpHoSubject{font-size:16px;font-weight:600;letter-spacing:-.2px}
        & .tpHoSubject small{margin-right:8px;font-weight:400}
        & .tpHoTools{background:#f7fafc;gap:4px;padding:7px 15px;margin:0;border-bottom:1px solid var(--stroke)}
        & .tpHoTools button{border:none;background:transparent;min-width:31px;min-height:31px;padding:3px 7px;font-size:15px}
        & .tpHoTools button:hover{background:#e4edf5}
        & .tpHoTools button:nth-child(3){margin-left:10px}
        & .tpHoRich{min-height:0!important;height:60vh;max-height:none!important;padding:20px 26px 8px!important;margin:0!important;border:none!important;border-radius:0!important;cursor:text;color:#1d3445}
        & .tpHoBy,& .tpHoLine,& .tpHoSubtitle{display:inline-block;width:100%;vertical-align:top}
        & .tpHoBy,& .tpHoLine{padding-left:11px;border-left:3px solid #dce5eb}
        & .tpHoBy{font-size:13px;color:#435e70;line-height:1.55}
        & .tpHoSubtitle{font-weight:650;font-size:14px;border-bottom:1px solid var(--stroke);padding-bottom:4px;margin-bottom:7px}
        & .tpHoBy>span{font-weight:500!important}
        & .tpHoBy.tpHoReply{margin-top:9px}
        & .tpHoLine.tpHoImportant{font-weight:500;color:#8e202d!important}
        & .tpHoRich>span:empty,& .tpHoSaved>span:empty{display:inline-block;height:10px}
        & .tpHoBy.tpHoPriority:before{content:'! Vigtigt';margin-right:8px}
        & .tpHoBy.tpHoOld,& .tpHoLine.tpHoOld{background:#fffae9;border-color:var(--gold)}
        & .tpHoOld>span{background-color:transparent!important}
        & .tpHoBy.tpHoPriority,& .tpHoLine.tpHoImportant{border-color:#bb2d36}
        & .tpHoBy.tpHoReply,& .tpHoLine.tpHoReply{margin-left:14px;width:calc(100% - 14px)}
        & .tpHoSignature{padding:4px 26px 16px;color:var(--muted);font-size:14px}
        & .tpHoSignature strong{color:var(--ink)}
        & .tpHoSignature:has(.tpHoDirect){padding-bottom:8px}
        & .tpHoDirect{border-radius:7px;background:#f0f6fa;padding:7px 10px;margin:9px 0 0;justify-content:space-between;font-size:13px}
        & .tpHoDirect>div{flex:1;min-width:110px}
        & .tpHoDirect button{margin-left:auto}
        @media(max-width:500px){
          & .tpHoSignature:has(.tpHoDirect){padding:4px 12px}
          & .tpHoDirect{margin-top:4px;padding:5px}
        }
        & .tpHoFoot{border-top:1px solid var(--stroke);padding:13px 18px;margin:0}
        & .tpHoContent.tpHoCompact{overflow:auto;display:block}
        & .tpHoCompact .tpHoRich{min-height:170px!important}
        @media(min-width:1180px){
          &.tpHoSplit{display:grid;width:min(1262px,100vw - 32px);grid-template-columns:39% 1fr;grid-template-rows:auto minmax(0,1fr);column-gap:20px;background:transparent;box-shadow:none;border:0}
          &.tpHoSplit .tpHoNav,&.tpHoSplit .tpHoSide,&.tpHoSplit .tpHoContent{background:white;border:1px solid #d5dfe6}
          &.tpHoSplit .tpHoExpand{display:block}
          &.tpHoSplit .tpHoHead .tpHoBack{display:none}
          &.tpHoSplit .tpHoNav{grid-column:1;grid-row:1;border-radius:11px 11px 0 0}
          &.tpHoSplit .tpHoSide{display:flex;grid-column:1;grid-row:2;border-top:0;border-radius:0 0 11px 11px}
          &.tpHoSplit .tpHoContent{grid-column:2;grid-row:1/3;border-radius:11px;overflow:hidden;min-width:0}
          &.tpHoSplit .tpHoContent.tpHoCompact{overflow:auto}
          &.tpHoSplit>[role=status]{position:absolute;bottom:1px;left:1px;width:calc(39% - 2px)}
        }
        @media(max-width:550px){
          & .tpHoContent,& .tpHoSide{padding:12px}
          & .tpHoNav{padding:0 12px;gap:12px}
          & .tpHoNav button{font-size:14px}
          & .tpHoDate{font-size:18px}
          & .tpHoArrows h3{font-size:13px}
          & .tpHoTools{gap:1px;padding:4px}
          & button{font-size:13px;padding:4px 7px}
          & .tpHoWeek button{font-size:12px}
        }
        @media(max-height:760px){
          & .tpHoNav button{padding-top:8px;padding-bottom:6px}
          & .tpHoActions{margin-top:7px;margin-bottom:8px}
          & .tpHoFoot,& .tpHoHead,& .tpHoSubject{padding:6px 12px}
          & .tpHoSignature{padding-bottom:7px}
          & .tpHoWeek button{padding:2px 0}
        }
        @media(pointer:coarse){& button{min-height:44px}& textarea,& input{font-size:16px}}
      }`;
    const side=el('div',undefined,'tpHoSide'), nav = el('div',undefined,'tpHoNav'), content = el('div',undefined,'tpHoContent'), status = el('div');
    status.setAttribute('role','status');
    status.setAttribute('aria-atomic','true');
    let setSequence=0;
    const unsavedMail='Ugemte rettelser i denne fane.';
    function mailStatus(message,tone='info') {
      status.dataset.tone=tone;
      status.textContent=message;
    }
    function restoreStatus(reset=true) {
      if (status.parentElement!==popup) content.before(status);
      if (reset) delete status.dataset.tone;
    }
    const dayTab = action('Dagens overlevering',()=>openDay(today()));
    const previousWorkday=()=>shiftDate(today(),-1);
    const archiveTab = action('Arkiv',()=>openDay(previousWorkday(),'archiveDay'));
    const dateListButton=()=>action('Datoliste',openArchive);
    const close = action('Luk',hide);
    close.textContent='×';close.title='Luk';close.setAttribute('aria-label','Luk');
    nav.append(dayTab,archiveTab,close);
    popup.append(css,nav,side,status,content);
    document.body.append(popup);

    let selectedDate, day, mail, view, editor, timer, observer, saving = false, previewOpen = false;
    let generation = 0, loading = false, manual = null;
    let lastViewRead = null, badgeObservation=null;
    let ownerId=null, carryUser=null, editUserId=null, archiveEvents=false, unseen=false;
    let markedDate,markedUser,dueTimer;
    const newNotes=new Set();
    const drafts=new Map();
    let expanded=false;
    const carryLabel='Viderefør til næste dag';
    const carryHelp='Bliver stående, indtil hændelsen afsluttes eller slettes manuelt, også når alle seks har set den.';
    const importantHelp='Følger med, indtil alle seks har set hændelsen, eller den afsluttes eller slettes.';
    const importantReminderHelp='Bliver stående ved seks Set, indtil påmindelsen fjernes eller hændelsen afsluttes.';
    const carryIdentityError='Din bruger til Set kunne ikke bekræftes. Du kan stadig læse hændelserne.';
    const states = {open:'Fælles kladde', outlook:'Klargjort til Outlook', sent:'Sendt'};
    function position() {
      const rect = dock.getBoundingClientRect();
      popup.style.right = popup.classList.contains('tpHoWide')?'16px':Math.max(8,window.innerWidth - rect.right)+'px';
      popup.style.bottom = Math.max(8,window.innerHeight - rect.top + 6)+'px';
      const height=Math.max(0,rect.top-14);
      popup.style.maxHeight=height+'px';
      popup.style.height=popup.classList.contains('tpHoSplit') && window.innerWidth>=1180?Math.min(850,height)+'px':'';
      content.classList.remove('tpHoCompact');
      const area=content.querySelector('.tpHoEvents,.tpHoMail');
      if (content.scrollHeight>content.clientHeight+1 || (area && area.clientHeight<70 && area.scrollHeight>area.clientHeight)) content.classList.add('tpHoCompact');
    }
    function hide() {
      if (saving) return;
      popup.hidden = true;
      generation++;
      loading=false;
      clearInterval(timer);
      clearTimeout(dueTimer);newNotes.clear();
      observer?.disconnect();
      window.removeEventListener('resize',position);
      window.removeEventListener('focus',rollToToday);
      document.removeEventListener('visibilitychange',onDayVisibility);
      button.setAttribute('aria-expanded','false');
      // Keep an unsaved edit in this tab while the user visits another Temponizer panel.
      if (!editor) {side.replaceChildren();content.replaceChildren();day=null;mail=null;}
      status.textContent = '';
      button.focus();
    }
    function current(token) {return token === generation && !popup.hidden;}
    function setView(next) {
      restoreStatus();
      view = next;popup.style.height='';side.replaceChildren();expanded=false;popup.classList.remove('tpHoWide','tpHoSplit');archiveEvents=false;unseen=false;
      dayTab.setAttribute('aria-pressed',String(next === 'day'));
      archiveTab.setAttribute('aria-pressed',String(next !== 'day'));
      status.textContent = '';
    }
    function controls(disabled) {
      saving = disabled;
      for (const control of side.querySelectorAll('button')) control.disabled=disabled || control.disabled;
      for (const b of [dayTab,archiveTab,close]) b.disabled = disabled || (!!editor && b !== close);
      if (editor) for (const node of editor.form.elements) node.disabled = disabled;
      editor?.formatting.setDisabled(disabled);
    }
    const fullDate=new Intl.DateTimeFormat('da-DK',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
    const cardDate=new Intl.DateTimeFormat('da-DK',{timeZone:'Europe/Copenhagen',day:'numeric',month:'short'});
    const cardTime=new Intl.DateTimeFormat('da-DK',{timeZone:'Europe/Copenhagen',hour:'2-digit',minute:'2-digit'});
    const cardDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Copenhagen'});
    function dateOK(value,limit=today()) {
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && value <= limit;
    }
    function formatDate(value) {
      return fullDate.format(new Date(value+'T12:00:00Z'));
    }
    const accessError='Adgang til overleveringen i SharePoint blev afvist. Kontrollér, at du er logget ind i Microsoft 365 med din arbejdskonto, og at kontoen har adgang til listen.';
    const missingParent='Hændelsen findes ikke længere på dagen. Du kan stadig kopiere din tekst.';
    const finishedParent='Hændelsen er afsluttet. Kopiér dit svar, og genåbn hændelsen for at følge op.';
    function replyBlocked(id,record) {
      if (!id) return '';
      const parent=record.notes.find(n=>n.id===id && !n.replyTo);
      return !parent ? missingParent : parent.task?.finishedAt ? finishedParent : '';
    }
    const lockedEditor='Overleveringen er låst. Du kan stadig kopiere din tekst.';
    const changedEdit='Teksten er ændret eller fjernet. Kopiér din rettelse, og åbn hændelsen igen.';
    const accountEdit='Din konto kan ikke bekræftes som forfatter. Du kan stadig kopiere teksten.';
    function draftBlocked(entry,record) {
      if (entry.original) return editBlocked(entry.original,record);
      if (record.state!=='open') return lockedEditor;
      if (!entry.userId || entry.userId!==editUserId) return accountEdit;
      return replyBlocked(entry.replyTo,record);
    }
    const expiredEdit='Arbejdsdagen er skiftet. Du kan stadig kopiere din tekst.';
    function sameText(a,b) {
      return a.text===b.text && JSON.stringify(a.format||[])===JSON.stringify(b.format||[])
        && JSON.stringify(a.mentions||[])===JSON.stringify(b.mentions||[]);
    }
    function editBlocked(original,record) {
      if (record.date!==today()) return expiredEdit;
      if (record.state!=='open') return lockedEditor;
      const current=record.notes.find(n=>n.id===original.id);
      if (!current || current.editId!==original.editId || current.replyTo!==original.replyTo || !sameText(current,original)) return changedEdit;
      if (!editUserId || current.authorId!==editUserId || original.authorId!==editUserId) return accountEdit;
      return '';
    }
    function readError(error) {
      return error?.code==='HANDOVER_ACCESS' || [401,403].includes(error?.status) ? accessError : 'Kunne ikke hente overleveringen. Prøv igen.';
    }
    function writingError(error) {
      if (readError(error)===accessError) return accessError;
      if (error?.code==='HANDOVER_FULL') return 'Notatet fylder mere end den plads, der er tilbage til dagens overlevering. Forkort teksten, og prøv igen.';
      if (error?.code==='HANDOVER_SETUP') return 'SharePoint-listen er ikke klar til at gemme overleveringer.';
      if (error?.code === 'HANDOVER_CONFLICT') return 'Kladde ændret. Gennemse den opdaterede overlevering.';
      if (error?.code === 'HANDOVER_CLOSED') return 'Overleveringen er låst for ændringer.';
      if (error?.code === 'HANDOVER_FORBIDDEN') return 'Kun medarbejderen, som klargjorde mailen, kan afslutte den.';
      return 'Handlingen kunne ikke bekræftes. Kontrollér status, før du prøver igen.';
    }
    function legacySignature(draft) {
      if (!draft || draft.signatureMode!==undefined || draft.source!=='manual-outlook' || !draft.requestedBy) return '';
      const suffix='\n\nVenlig hilsen\n'+draft.requestedBy+'\nVikarkonsulent · AjourCare';
      return draft.body.endsWith(suffix)?suffix:'';
    }
    function appendFormattedText(target,text,format=[],offset=0,rangeIndex=0,important=false,mentions=[]) {
      let cursor=0;
      for (const [from,to,id] of mentions) {
        const start=from-offset,end=to-offset;
        const name=text.slice(start,end);
        rangeIndex=appendStyledText(target,text.slice(cursor,start),format,offset+cursor,rangeIndex,important);
        const link=handoverProfileLink(id,name);
        link.replaceChildren();
        rangeIndex=appendStyledText(link,name,format,from,rangeIndex,false,true);
        target.append(link);
        cursor=end;
      }
      return appendStyledText(target,text.slice(cursor),format,offset+cursor,rangeIndex,important);
    }
    function appendStyledText(target,text,format,offset,rangeIndex,important,profile=false) {
      let written=0;
      while (rangeIndex<format.length) {
        const [from,to,mask]=format[rangeIndex];
        if (from>=offset+text.length) break;
        if (to>offset) {
          const start=Math.max(0,from-offset), end=Math.min(text.length,to-offset);
          target.append(text.slice(written,start));
          const run=el('span',text.slice(start,end));
          if (mask&1) run.style.fontWeight='bold';
          if (mask&2) run.style.fontStyle='italic';
          if ((mask&4) && !important) run.style.color='#174c85';
          if (mask&16) run.style.textDecoration='underline';
          if ((mask&32) && !profile) run.style.color='#962b2b';
          if (mask&8) run.style.backgroundColor='#fff2a8';
          target.append(run);written=end;
          if (to>offset+text.length) break;
        }
        rangeIndex++;
      }
      target.append(text.slice(written));
      return rangeIndex;
    }
    function appendMailBody(target,text,format,forClipboard=false,mentions=[]) {
      let offset=0, rangeIndex=0, next=0;
      for (const line of text.split('\n')) {
        const important=line.startsWith('Vigtigt · ');
        const part=important?el('strong',undefined,'tpHoImportant'):target.matches('.tpHoRich,.tpHoSaved')?el('span'):document.createDocumentFragment();
        if (important) part.style.color='#962b2b';
        const start=next;
        while (next<mentions.length && mentions[next][0]<offset+line.length) next++;
        rangeIndex=appendFormattedText(part,line,format,offset,rangeIndex,important,mentions.slice(start,next));
        if (forClipboard) {
          const paragraph=el('p');
          paragraph.append(line?part:el('br'));
          target.append(paragraph);
        } else {
          if (offset) target.append('\n');
          target.append(part);
        }
        offset+=line.length+1;
      }
    }
    function styleCounts(row) {
      if (!handoverCountLine(row.textContent) || row.children.length) return;
      row.replaceChildren(...row.textContent.split(/(\d+)/).map((part,i)=>i%2?el('b',part):part));
    }
    function styleMail(target,blocks=[]) {
      const rows=Array.from(target.children);
      for (const row of rows) styleCounts(row);
      let carried=false, thread=false, reply=false;
      const anchors=new Map();
      for (let i=0;i<rows.length;i++) {
        const part=rows[i],text=part.textContent;
        if (!text) {thread=false;continue;}
        if (text==='I dag' || text==='Videreført') {
          carried=text==='Videreført';thread=false;part.classList.add('tpHoSubtitle');continue;
        }
        if (/ · \d{1,2}\. .+ kl\. \d\d[.:]\d\d$/.test(text)) {
          thread=true;reply=text.startsWith('Opfølgning · ');part.classList.add('tpHoBy');
          if (rows[i+1]?.textContent.startsWith('Vigtigt · ')) part.classList.add('tpHoPriority');
          const match=blocks.filter(b=>b.lines[0]?.text===text && !anchors.has(b.id));
          if (match.length===1) {part.dataset.root=match[0].root;anchors.set(match[0].id,match[0].root);}
        } else if (thread) {
          part.classList.add('tpHoLine');
          if (rows[i-1]?.dataset.root) part.dataset.root=rows[i-1].dataset.root;
          if (text.startsWith('Vigtigt · ') && rows[i-1]?.classList.contains('tpHoPriority')) {
            const walker=document.createTreeWalker(part,NodeFilter.SHOW_TEXT);
            let remaining='Vigtigt · '.length,run;
            const chunks=[];
            while (remaining && (run=walker.nextNode())) {
              if (!run.length) continue;
              if (run.length>remaining) run.splitText(remaining);
              remaining-=run.length;chunks.push(run);
            }
            for (const prefix of chunks) {
              const marker=el('span');marker.style.fontSize='0';prefix.before(marker);marker.append(prefix);
            }
          }
        }
        if (thread && carried) part.classList.add('tpHoOld');
        if (thread && reply) part.classList.add('tpHoReply');
      }
    }
    function appendMail(target, draft, frozen, forOutlook = false) {
      const block = el('div',undefined,'tpHoMail');
      if (!draft.savedAt) block.append(el('h3',draft.subject));
      if (!frozen && Array.isArray(draft.lines)) {
        for (const line of draft.lines) {
          const paragraph=el('p',undefined,line.important?'tpHoImportant':'');
          appendFormattedText(paragraph,line.text,line.format,0,0,line.important,line.mentions);
          block.append(paragraph);
        }
      } else {
        const body=el('p');
        const copyable=el('span',undefined,'tpHoCopy');
        let text=draft.body;
        // 7.14.38 sealed its generated signature into the snapshot without a format marker.
        const suffix=forOutlook && legacySignature(draft);
        if (suffix) text=text.slice(0,-suffix.length);
        if (draft.savedAt) copyable.classList.add('tpHoSaved');
        appendMailBody(copyable,text,draft.format,false,draft.mentions);
        if (draft.savedAt) styleMail(copyable);
        body.append(copyable,document.createTextNode(draft.body.slice(text.length)));
        block.append(body);
      }
      target.append(block);
    }
    function appendSignature() {
      const signature=el('div',undefined,'tpHoSignature');
      const open=day.state==='open', name=open?mail?.signatureName:day.delivery?.requestedBy;
      const heading=name?(open?'Din Outlook-signatur':'Afsenderens Outlook-signatur'):'Signatur fra Outlook';
      if (open && name) {
        signature.append(el('p','Venlig hilsen'),el('strong',name),' · AjourCare　',el('small',heading));
        content.append(signature);return;
      }
      signature.append(el('small',heading));
      if (name && (open || (day.state==='outlook' && day.delivery?.signatureMode==='outlook'))) {
        signature.append(el('p','Venlig hilsen'),el('strong',name));
      } else if (name && !legacySignature(day.delivery)) {
        signature.append(el('p',name));
      }
      const hint=day.state==='sent'?'Se den sendte mail i Outlook for den faktiske signatur.':
        open && name?'Din fulde signatur indsættes i Outlook.':'Den fulde signatur vælges i Outlook.';
      signature.append(el('p',hint));
      content.append(signature);
    }
    function manualFields(send,blocked,direct) {
      const missing=['created','booked'].filter(key=>mail?.sourceCounts?.[key]===null);
      if (!missing.length || !manual) return;
      const form=el('form'), row=el('div',undefined,'tpHoRow'), fields={}, scope=manual;
      form.append(el('small','Indtast de manglende vagttal for den valgte arbejdsdato.'));
      const canSend=()=>mail?.complete && Number.isSafeInteger(mail.authorId) && mail.authorId>0 && mail.body?.trim() && mail.subject?.trim();
      const dirty=()=>missing.some(key=>(scope.draft[key]??'')!==String(scope.values[key]??''));
      for (const key of missing) {
        const label=el('label',key==='created'?'Oprettede vagter':'Bookede vagter');
        const input=el('input');input.type='number';input.min='0';input.step='1';input.style.width='6em';
        input.value=scope.draft[key] ?? String(scope.values[key]??'');
        input.addEventListener('input',()=>{
          if (manual!==scope) return;
          scope.draft[key]=input.value;
          send.disabled=blocked || !canSend() || dirty();
            direct.disabled=send.disabled || (sender?.queueOnly && paused(mail.authorId,selectedDate));
        });
        fields[key]=input;label.append(input);row.append(label);
      }
      const use=el('button','Brug i mailudkast');use.type='submit';form.append(row,use);
      form.addEventListener('submit',async e=>{
        e.preventDefault();
        if (saving || manual!==scope) return;
        const values={};
        for (const key of missing) {
          const value=fields[key].value;
          if (value==='') continue;
          if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
            status.textContent='Angiv et helt antal på mindst 0.';fields[key].focus();return;
          }
          values[key]=Number(value);
        }
        scope.applyCounts=true;scope.values=values;scope.draft=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,String(v)]));
        direct.disabled=send.disabled=true;use.disabled=true;await refresh(true);
      });
      if (dirty()) direct.disabled=send.disabled=true;
      content.append(form);
    }
    function appendDeleteNote(node, note, record, renderDate) {
      if (view!=='day' || record.state!=='open' || record.date!==renderDate) return;
      const label=note.replyTo?'Slet opfølgning':'Slet hændelse';
      const trigger=action('×',ask);
      trigger.className='tpHoDelete';trigger.dataset.noteId=note.id;
      trigger.setAttribute('aria-label',label);trigger.title=label;
      node.prepend(trigger);
      function ask() {
        if (saving || popup.hidden || !trigger.isConnected || previewOpen || view!=='day'
          || day?.state!=='open' || day.date!==record.date || popup.querySelector('dialog[open]')) return;
        if (record.date!==today()) {openDay(today());return;}
        const replies=record.notes.filter(reply=>reply.replyTo===note.id);
        const expectedReplies=replies.map(reply=>reply.id);
        const expectedEdits=[note,...replies].map(n=>n.editId||null);
        const dialog=el('dialog'), title=label+'?', actions=el('div',undefined,'tpHoRow');
        dialog.setAttribute('aria-label',title);
        dialog.append(el('strong',title),el('blockquote',note.text));
        if (expectedReplies.length) dialog.append(el('p',expectedReplies.length+' '+(expectedReplies.length===1?'opfølgning slettes':'opfølgninger slettes')+' også.'));
        else if (!note.replyTo) dialog.append(el('p','Ingen opfølgninger slettes.'));
        if (!note.replyTo && note.carryForward) dialog.append(el('p','Hændelsen og dens opfølgninger vises heller ikke på kommende dage.'));
        let processing=false;
        function dismiss() {
          dialog.close();dialog.remove();
          const buttons=Array.from(content.querySelectorAll('.tpHoDelete'));
          const focus=buttons.find(b=>b.dataset.noteId===note.id) || buttons.find(b=>b.dataset.noteId===note.replyTo)
            || content.querySelector('button') || dayTab;
          if (!popup.hidden) focus.focus();
        }
        const cancel=action('Annuller',()=>{if (!processing) dismiss();});
        const confirm=action('Slet',async()=>{
          if (processing || saving || !dialog.open || popup.hidden) return;
          if (record.date!==today() || selectedDate!==record.date || view!=='day' || previewOpen || day?.state!=='open') {
            dismiss();
            if (view==='day' && record.date!==today()) openDay(today());
            status.textContent='Du kan kun slette fra dagens åbne kladde.';
            return;
          }
          processing=true;cancel.disabled=true;confirm.disabled=true;
          controls(true);++generation;loading=false;
          let message;
          try {
            const ids=[note.id,...expectedReplies];
            if (day.notes.find(n=>n.id===note.id)?.task?.id!==note.task?.id ||
                ids.some((id,i)=>(day.notes.find(n=>n.id===id)?.editId||null)!==expectedEdits[i])) {
              throw Object.assign(Error(),{code:'HANDOVER_CONFLICT'});
            }
            const observation=badge?.capture?.();
            const updated=await store.removeNote(record.date,{id:note.id,expectedReplies,
              ...(note.task?{expectedTaskId:note.task.id}:{}),
              ...(expectedEdits.some(Boolean)?{expectedEdits}:{})});
            if (updated?.date!==record.date || !Object.hasOwn(states,updated.state) || !Array.isArray(updated.notes)
              || updated.notes.some(n=>n.id===note.id || n.replyTo===note.id || expectedReplies.includes(n.id))) throw Error();
            day=updated;mail=null;badgeObservation=observation;controls(false);renderDay();
            message=note.replyTo?'Opfølgningen er slettet.':'Hændelsen er slettet.';
          } catch(error) {
            controls(false);
            await refresh(true);
            if (error?.code==='HANDOVER_CONFLICT') message='Hændelsen er ændret. Gennemgå opfølgningerne, og bekræft sletningen igen.';
            else if (error?.code==='HANDOVER_DATE') message='Du kan kun slette fra dagens åbne kladde.';
            else message=writingError(error);
            if (!day && status.textContent && status.textContent!==message) message+=' '+status.textContent;
          } finally {
            controls(false);dismiss();
          }
          status.textContent=message;
        });
        actions.append(cancel,confirm);dialog.append(actions);popup.append(dialog);
        dialog.addEventListener('keydown',event=>{if(event.key==='Escape')event.stopPropagation();});
        dialog.addEventListener('cancel',event=>{event.preventDefault();if (!processing) dismiss();});
        dialog.showModal();cancel.focus();
      }
    }
    async function updateCarry(trigger,note,record,acknowledge) {
      if (saving || editor || !trigger.isConnected || popup.hidden || rollToToday() ||
          day?.date!==record.date || day.state!=='open') return;
      const reader=carryUser;
      if (acknowledge && (record.date!==today() || !reader || note.carrySeen?.includes(reader.carryReader))) return;
      controls(true);++generation;loading=false;
      if (acknowledge) {
        ++setSequence;
        mailStatus('Gemmer dit Set …');
        trigger.setAttribute('aria-busy','true');
        trigger.textContent='Gemmer …';
      } else status.textContent='';
      for (const control of content.querySelectorAll('button')) control.disabled=true;
      const matchesReader=entry=>entry?.id===note.id && entry.byId===reader?.id && entry.reader===reader?.carryReader;
      let receipt=null, writeError;
      try {
        const updated=acknowledge
          ? await store.acknowledgeCarry(record.date,{id:note.id,expectedUserId:reader.id,...(note.editId?{expectedEditId:note.editId}:{})})
          : await store.markCarryForward(record.date,{id:note.id});
        if (updated?.date!==record.date || !Object.hasOwn(states,updated.state) || !Array.isArray(updated.notes)) throw Error();
        const root=updated.notes.find(n=>n.id===note.id && !n.replyTo);
        if (acknowledge) {
          const confirmed=updated.carryReceipt;
          if (!matchesReader(confirmed) || typeof confirmed.complete!=='boolean' ||
            (confirmed.complete && note.important && !root?.task?.remindAt && !root?.task?.finishedAt ? !!root :
              !root?.carrySeen?.includes(reader.carryReader) || (confirmed.complete && root.carrySeen.length!==6))) throw Error();
          receipt=confirmed;
        } else {
          if (root?.carryForward!==true) throw Error();
        }
        day=updated;mail=null;
      } catch(error) {
        writeError=error;
      }
      controls(false);
      if (rollToToday()) return;
      const checking='Tjekker din kvittering …';
      if (acknowledge) {
        trigger.textContent='Tjekker …';
        mailStatus(checking);
      }
      const read=refresh(true), token=generation;
      const fresh=await read;
      if (!current(token) || !fresh || editor) return;
      // In split view the same status also reports edits made while waiting for SharePoint.
      const draft=acknowledge && previewOpen && drafts.get(record.date);
      if (!status.textContent || (acknowledge && (status.textContent===checking ||
          (previewOpen && status.textContent===unsavedMail)))) {
        const root=fresh.notes.find(n=>n.id===note.id && !n.replyTo);
        let message=writeError?.causeCode==='HANDOVER_ACCESS'?accessError:writingError(writeError);
        if (writeError?.code==='HANDOVER_FORBIDDEN' && acknowledge) message='Din bruger kunne ikke kvittere for hændelsen.';
        const canUseReadback=!writeError || ((!writeError.code || writeError.code==='HANDOVER_UNCONFIRMED') &&
          readError(writeError)!==accessError && writeError.causeCode!=='HANDOVER_ACCESS');
        if (canUseReadback && (!root || root.editId===note.editId)) {
          if (!acknowledge && root?.carryForward) message='Hændelsen er markeret til videreføring.';
          else if (receipt?.complete && note.important && !root) message='Alle seks har set hændelsen.';
          else if (receipt?.complete && note.important && root?.carrySeen?.length===6 && root.task?.remindAt)
            message='Alle seks har set hændelsen. Den bliver stående med påmindelsen.';
          else if (receipt?.complete && !note.important && root?.carrySeen?.length===6) message='Alle seks har set hændelsen. Den bliver stående, indtil den slettes.';
          else if (acknowledge && root?.carrySeen?.includes(reader.carryReader) &&
              (receipt || fresh.carryAcknowledgments?.some(matchesReader) || fresh.carryExtra?.some(matchesReader))) {
            message=carryUser?.id===reader.id && carryUser?.carryReader===reader.carryReader
              ? 'Dit Set er registreret.' : 'Set er registreret for '+reader.carryReader+'.';
          } else if (!root) message=(writeError?message+' ':'')+'Hændelsen vises ikke længere på denne dag.';
        }
        status.textContent=draft?.modified && draft.tools.rich.isConnected ? message+' '+unsavedMail : message;
      }
      const group=Array.from(content.querySelectorAll('article')).find(a=>a.dataset.noteId===note.id);
      (group?.querySelector('.tpHoCarryActions button:not(:disabled)') || content.querySelector('button') || dayTab).focus();
    }
    const taskZone=new Intl.DateTimeFormat('sv-SE',{
      timeZone:'Europe/Copenhagen',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
    });
    function taskTime(ms) {return taskZone.format(ms).replace(' ','T');}
    function reminderUtc(value) {
      // Only accept an unambiguous wall-clock minute, irrespective of the device time zone.
      const stamp=Date.parse(value+'Z');
      if (!Number.isFinite(stamp)) return null;
      const matches=[1,2].map(h=>stamp-h*3600000).filter(ms=>taskTime(ms)===value);
      return matches.length===1 ? matches[0] : null;
    }
    const taskFormats=[undefined,'numeric'].map(year=>new Intl.DateTimeFormat('da-DK',{
      timeZone:'Europe/Copenhagen',day:'numeric',month:'short',year,hour:'2-digit',minute:'2-digit'
    }));
    function taskStamp(time) {
      const ms=Date.parse(time);
      const sameYear=taskTime(ms).slice(0,4)===taskTime(Date.now()).slice(0,4);
      return taskFormats[sameYear?0:1].format(ms);
    }
    function captureNewNotes(record) {
      if (markedDate!==record.date || markedUser!==editUserId) {
        newNotes.clear();markedDate=record.date;markedUser=editUserId;
      }
      if (!editUserId || !badge?.newIds) return;
      for (const id of badge.newIds(record,editUserId)) newNotes.add(id);
      for (const n of record.notes) if (n.task?.finishedAt) newNotes.delete(n.id);
    }
    function savedTask(record,id) {
      return record?.notes?.find(note=>note.id===id)?.task || record?.taskChanges?.find(change=>change.id===id)?.task;
    }
    async function changeTask(trigger,record,n,kind,remindAt) {
      if (saving || editor || !trigger.isConnected || popup.hidden || previewOpen || view!=='day' ||
          !editUserId || day?.date!==record.date || day.revision!==record.revision || day.state!=='open' || rollToToday()) return;
      if (kind==='release' && n.task.ownerId!==editUserId &&
          !window.confirm('Frigiv opgaven fra '+n.task.ownerName+', så en anden kan tage den?')) return;
      const input={id:n.id,expectedUserId:editUserId,expectedEditId:n.editId||null,
        expectedTaskId:n.task?.id||null,taskId:crypto.randomUUID(),action:kind,...(remindAt?{remindAt}:{})};
      controls(true);++generation;loading=false;status.textContent='Gemmer …';
      for (const control of content.querySelectorAll('button,input')) control.disabled=true;
      let error;
      try {
        const updated=await store.updateTask(record.date,input);
        const task=savedTask(updated,n.id);
        if (updated?.date!==record.date || task?.id!==input.taskId) throw Error();
        day=updated;mail=null;
      } catch (e) {error=e;}
      controls(false);status.textContent='';
      if (rollToToday()) return;
      const read=refresh(true),token=generation;
      const fresh=await read;
      if (!current(token) || !fresh || editor) return;
      const result=savedTask(fresh,n.id);
      if (result?.id!==input.taskId) {
        status.textContent=error?.code==='HANDOVER_FORBIDDEN'?'Din konto kunne ikke bekræftes.':
          (error?.code==='HANDOVER_CONFLICT'||result?.id!==n.task?.id)?'En kollega har ændret hændelsen. Se den seneste status.':
          writingError(error);
        return;
      }
      if (kind==='finish') status.textContent='Flyttet til Afsluttet. Du kan genåbne den i dag.';
      if (kind==='reopen') status.textContent=fresh.notes.some(note=>note.id===n.id)
        ?'Hændelsen er genåbnet.':'Alle seks har set hændelsen. Du finder den i arkivet.';
      if (kind==='remind') {
        const root=fresh.notes.find(note=>note.id===n.id);
        const later=handoverWorkDate(remindAt)!==record.date;
        if (result.remindAt!==remindAt || !root || (later && !root.carryForward) || (root.important && !result.holdForReminder))
          status.textContent=writingError();
        else status.textContent='Påmindelsen er gemt for alle på vagt.'+(later && !n.carryForward?' Hændelsen videreføres automatisk.':'');
      }
      if (kind==='cancelReminder') status.textContent='Påmindelsen er fjernet.'+
        (n.important && !fresh.notes.some(note=>note.id===n.id)?' Du finder hændelsen i arkivet.':'');
      const card=threadCard(n.id);
      (card?.querySelector('.tpHoTaskToggle') || content.querySelector('button') || dayTab).focus({preventScroll:true});
    }
    const reminderForms=new WeakMap();
    function closeReminder() {
      content.querySelector('.tpHoReminder')?.remove();
      content.querySelector('.tpHoBell[aria-expanded=true]')?.setAttribute('aria-expanded','false');
    }
    function openReminder(trigger,record,n,restore=null) {
      if (saving || editor || !trigger.isConnected || popup.hidden || previewOpen ||
          day?.date!==record.date || day.revision!==record.revision || rollToToday()) return;
      const existing=content.querySelector('.tpHoReminder');
      if (existing) {
        const wasOpen=existing.parentElement===trigger.closest('article');
        closeReminder();
        if (wasOpen) return;
      }
      const box=el('form',undefined,'tpHoReminder'),label=el('label','Fælles påmindelse'),input=el('input');
      input.type='datetime-local';input.required=true;input.setAttribute('aria-label','Tidspunkt for påmindelse');
      input.value=restore?.value ?? taskTime(n.task?.remindAt ? Date.parse(n.task.remindAt) : Date.now()+1800000);
      reminderForms.set(box,{input,n,user:editUserId});
      label.append(input);
      const short=el('div',undefined,'tpHoRow'),row=el('div',undefined,'tpHoRow'),alert=el('small');
      alert.setAttribute('role','alert');
      const cancel=()=>{box.remove();trigger.setAttribute('aria-expanded','false');trigger.focus();position();};
      for (const minutes of [15,30,60]) short.append(action(minutes===60?'Om 1 time':'Om '+minutes+' min',()=>{
        input.value=taskTime(Date.now()+minutes*60000);alert.textContent='';
      }));
      short.append(action('I morgen',()=>{
        const now=taskTime(Date.now());
        input.value=shiftDate(now.slice(0,10),1)+(input.value||now).slice(10);
        alert.textContent='';
      }));
      input.addEventListener('input',()=>{alert.textContent='';});
      const save=el('button','Gem påmindelse','tpHoPrimary');save.type='submit';
      row.append(save,action('Annuller',cancel));
      if (n.task?.remindAt) row.append(action('Fjern påmindelse',e=>changeTask(e.currentTarget,record,n,'cancelReminder')));
      box.append(label,short,el('small','Dansk tid · '+(n.important?importantReminderHelp:
        n.carryForward?'Alle på vagt får en markering i Temponizer.':
        'Hændelsen videreføres automatisk, hvis du vælger en senere arbejdsdag.')),row,alert);
      box.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(!saving)cancel();}});
      box.addEventListener('submit',e=>{
        e.preventDefault();
        const ms=reminderUtc(input.value);
        if (!ms) alert.textContent='Vælg en entydig dansk tid uden for skiftet til sommer- eller vintertid.';
        else if (ms<=Date.now()) alert.textContent='Vælg et tidspunkt i fremtiden.';
        else {changeTask(save,record,n,'remind',new Date(ms).toISOString());return;}
        input.focus();
      });
      trigger.setAttribute('aria-expanded','true');trigger.closest('article').append(box);position();
      if (!restore || restore.focus) {input.focus();box.scrollIntoView({block:'nearest'});}
    }
    function taskStatus(node,n,live) {
      const t=n.task;
      if (!t) return;
      const info=el('div',undefined,'tpHoTask');
      if (t.finishedAt) {
        node.classList.add('tpHoDone');
        info.append(el('span','Afsluttet af '+t.finishedBy),el('small',taskStamp(t.finishedAt)));
      } else {
        if (t.ownerName) info.append(el('span','Ansvarlig · '+t.ownerName));
        if (t.remindAt) {
          const due=live && Date.parse(t.remindAt)<=Date.now();
          info.append(el('span',(due?'Påmindelse nu':'Påmindelse')+' · '+taskStamp(t.remindAt),
            due?'tpHoDue':'tpHoDeadline'));
        }
      }
      if (info.childElementCount) node.append(info);
    }
    function taskButtons(row,record,n) {
      const add=(name,kind,label=name)=>{
        const btn=action(label,()=>changeTask(btn,record,n,kind));
        btn.className='tpHoFlat '+(kind==='finish'?'tpHoFinish':'tpHoTaskToggle');
        btn.title=name;btn.setAttribute('aria-label',name);row.append(btn);
      };
      if (n.task?.finishedAt) {add('Genåbn','reopen');return;}
      if (n.task?.ownerId) add('Frigiv','release');else add('Jeg tager den','take');
      const bell=action('',()=>openReminder(bell,record,n));
      bell.className='tpHoFlat tpHoBell';bell.title=n.task?.remindAt?'Ret eller fjern påmindelse':'Påmindelse';
      bell.setAttribute('aria-label','Påmindelse');bell.setAttribute('aria-expanded','false');
      bell.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 10a7 7 0 0 1 14 0c0 5 2 5 2 7H3c0-2 2-2 2-7M10 20a2.4 2.4 0 0 0 4 0"/></svg>';
      row.append(bell);add('Markér som afsluttet','finish','✓ Afslut');
    }
    function appendNotes(target, record, editable) {
      const nodes = new Map(), notes = record.notes || [];
      const inherited=n=>n.carryForward && n.carryFrom && n.carryFrom<record.date;
      // Share the work date only while building these cards. Actions recheck it at click time.
      const renderDate=today(), isToday=record.date===renderDate;
      const live=editable && view==='day' && isToday;
      const canAct=live && !previewOpen && editUserId && store.updateTask;
      const needsSet=n=>!n.task?.finishedAt && n.carryForward && !n.carrySeen?.includes(carryUser?.carryReader);
      if (live) {
        const filters=el('div',undefined,'tpHoRow tpHoFilters');
        if (carryUser || !notes.some(n=>n.carryForward)) {
          for (const [label,active] of [['Alle',false],['Ikke set af mig',true]]) {
            const filter=action(label,()=>{unseen=active;renderDay();});
            const total=notes.filter(n=>!n.replyTo && (!active || needsSet(n))).length;
            filter.setAttribute('aria-label',label);filter.append(' ('+total+')');
            filter.setAttribute('aria-pressed',String(unseen===active));filters.append(filter);
          }
        } else {
          unseen=false;
          filters.append(el('small','Set kræver en bekræftet arbejdskonto.'),action('Kontrollér konto',()=>refresh(true)));
        }
        if (!previewOpen) {
          const due=notes.filter(n=>!n.replyTo && !n.task?.finishedAt && Date.parse(n.task?.remindAt)<=Date.now());
          if (due.length) {
            const jump=action(due.length+(due.length===1?' påmindelse':' påmindelser'),()=>{
              if (unseen) {unseen=false;renderDay();}
              const next=threadCard(due[0].id);
              next?.querySelector('.tpHoBell')?.focus();next?.scrollIntoView({block:'nearest'});
            });
            jump.className='tpHoDue';filters.append(jump);
          }
        }
        target.append(filters);
      }
      const list=el('section',undefined,'tpHoEvents');list.tabIndex=0;list.setAttribute('aria-label','Hændelser');
      target.append(list);target=list;
      if (!notes.length) target.append(el('p','Ingen notater endnu.'));
      for (const note of notes) {
        const node = el('article');node.dataset.noteId=note.id;
        const timestamp = new Date(note.createdAt);
        const validStamp=Number.isFinite(+timestamp);
        const meta=el('div',undefined,'tpHoMeta'),line=el('span');
        if (note.replyTo) line.append('Opfølgning · ');
        const author=note.author || note.initials || '';
        const name=el('b',author);
        if (note.initials && note.initials!==author) name.title=note.initials;
        line.append(name);
        if (validStamp) line.append(' · '+cardDate.format(timestamp)+' kl. '+cardTime.format(timestamp));
        if (note.editedAt) {
          const edited=new Date(note.editedAt);
          if (Number.isFinite(+edited)) line.append(' · Redigeret '+cardDate.format(edited)+' kl. '+cardTime.format(edited));
        }
        if (inherited(note) && dateOK(note.carryFrom,renderDate) && (!validStamp || cardDay.format(timestamp)!==note.carryFrom)) line.append(' · Fra '+formatDate(note.carryFrom));
        if (note.important) {node.classList.add('tpHoUrgent');meta.append(el('strong','! Vigtigt','tpHoImportant'));}
        if (live && !note.replyTo && !note.task?.finishedAt && newNotes.has(note.id)) meta.append(el('span','Ny','tpHoNew'));
        meta.append(line);node.append(meta);
        const paragraph=el('p');
        appendFormattedText(paragraph,note.text,note.format,0,0,false,note.mentions);
        node.append(paragraph);
        if (editable && !previewOpen) appendDeleteNote(node,note,record,renderDate);
        if (live && !previewOpen && store.editNote && editUserId && note.authorId===editUserId) {
          const edit=action('✎',()=>{if(edit.isConnected && !popup.hidden) startEdit(note.replyTo,note);});
          edit.className='tpHoEdit';edit.title=note.replyTo?'Redigér opfølgning':'Redigér hændelse';
          edit.setAttribute('aria-label',edit.title);node.prepend(edit);
        }
        if (!note.replyTo) {
          taskStatus(node,note,live);
          const row=el('div',undefined,'tpHoRow tpHoCarryActions');
          if (note.carryForward && !note.task?.finishedAt) {
            if (inherited(note)) node.classList.add('tpHoCarry');
            else row.append(el('small','↪ Videreføres i morgen'));
            const seen=note.carrySeen || [];
            const help=!note.important?carryHelp:note.task?.remindAt?importantReminderHelp:importantHelp;
            const detail=el('small','Set af '+(seen.join(', ')||'ingen endnu')+'. '+help);
            detail.hidden=true;
            const count=action('Set af '+seen.length+' af 6',()=>{detail.hidden=!detail.hidden;count.setAttribute('aria-expanded',String(!detail.hidden));});
            count.className='tpHoFlat';count.setAttribute('aria-expanded','false');
            if (seen.length) {
              const names=el('span',' · '+seen.join(', '));names.style.cssText='position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)';
              count.append(names);
            }
            row.append(count);node.append(detail);
            if (editable && isToday) {
              const acknowledge=action('Set',()=>updateCarry(acknowledge,note,record,true));
              acknowledge.setAttribute('aria-label','Set');
              acknowledge.disabled=!carryUser || seen.includes(carryUser.carryReader);
              if (carryUser && acknowledge.disabled) acknowledge.className='tpHoChecked';
              row.append(acknowledge);
            }
          }
          if (editable && !note.task?.finishedAt) {
            const follow=action('↳ Følg op',()=>startEdit(note.id));
            follow.setAttribute('aria-label','Tilføj opfølgning');follow.className='tpHoFlat tpHoFollow';
            if (!note.carryForward) {
              const mark=action(carryLabel,()=>updateCarry(mark,note,record,false));
              mark.title=carryHelp;mark.setAttribute('aria-label',carryLabel);mark.textContent='↪ Viderefør';mark.className='tpHoMark tpHoFlat';row.append(mark);
            }
            if (canAct) taskButtons(row,record,note);
            row.append(follow);
          } else if (canAct) taskButtons(row,record,note);
          if (row.childElementCount) node.append(row);
        }
        nodes.set(note.id,node);
      }
      for (const n of notes) {
        const parent=nodes.get(n.replyTo);
        if (parent) parent.insertBefore(nodes.get(n.id),parent.querySelector(':scope > .tpHoCarryActions'));
      }
      for (const section of ['today','carry','done']) {
        const carried=section==='carry';
        const group=notes.filter(n=>!nodes.has(n.replyTo) && (n.task?.finishedAt?'done':inherited(n)?'carry':'today')===section &&
          (!unseen || needsSet(n)));
        if (!group.length) continue;
        if (carried) group.sort((a,b)=>Number(!!b.important)-Number(!!a.important));
        const heading=el('h3',section==='done'?'Afsluttet':carried?'Videreført':view==='day'?'I dag':'Oprettet på dagen');
        heading.append(el('span',String(group.length)));target.append(heading);
        for (const n of group) target.append(nodes.get(n.id));
      }
      if (unseen && !target.childElementCount) target.append(el('p','Du har set alle hændelser til videreføring.'));
    }
    function shiftDate(date,offset) {
      return new Date(Date.parse(date+'T12:00:00Z')+offset*86400000).toISOString().slice(0,10);
    }
    function weekStrip(date) {
      const row=el('div',undefined,'tpHoWeek'),end=shiftDate(date,3)>today()?today():shiftDate(date,3);
      for (let i=-6;i<=0;i++) {
        const key=shiftDate(end,i);
        const select=action(new Date(key+'T12:00Z').toLocaleDateString('da-DK',{weekday:'short',timeZone:'UTC'}),()=>openDay(key,'archiveDay'));
        select.append(el('b',String(Number(key.slice(-2)))));
        select.setAttribute('aria-label',formatDate(key));select.setAttribute('aria-pressed',String(key===date));row.append(select);
      }
      return row;
    }
    function dateControl(date) {
      if (date) {
        const row=el('div',undefined,'tpHoDates tpHoRow'),picker=el('input');picker.type='date';picker.value=date;picker.max=today();
        picker.setAttribute('aria-label','Gå til dato');
        picker.addEventListener('change',()=>{if (dateOK(picker.value)) openDay(picker.value,'archiveDay');});
        row.append(el('h3','Arkiv'),dateListButton(),picker);return row;
      }
      const form = el('form',undefined,'tpHoRow'), label = el('label','Arbejdsdato');
      const field=el('input');field.type='date';field.required=true;field.max=today();field.value=previousWorkday();
      const open=el('button','Åbn dato');open.type='submit';
      field.addEventListener('focus',()=>{field.max=today();});
      form.addEventListener('submit',e=>{
        e.preventDefault();
        if (dateOK(field.value)) openDay(field.value,'archiveDay');
      });
      label.append(field);form.append(label,open);
      return form;
    }
    function rollToToday() {
      if (!popup.hidden && view==='archive') {
        const picker=content.querySelector('input[type=date]');
        if (picker) picker.max=today();
      }
      if (popup.hidden || view !== 'day' || editor || previewOpen || saving || selectedDate === today()) return false;
      openDay(today());
      return true;
    }
    function recheckEditor() {
      // Reopening never authorizes a save from a cached account or revision.
      editUserId=null;
      editor.save.disabled=true;
      void refresh(true);
    }
    async function onDayVisibility() {
      if (popup.hidden || document.hidden || saving || rollToToday()) return;
      if (editor) {recheckEditor();return;}
      // Catch up immediately after a missed interval. Rapid tab switches
      // must not repeatedly load a still fresh view or bypass the 30s timer.
      const age = Date.now() - lastViewRead;
      if (!day || lastViewRead === null || age < 0 || age >= 30000) {void refresh();return;}
      if (view!=='day' || previewOpen || loading || !content.querySelector('.tpHoEvents')) return;
      if (editUserId || carryUser) {
        const token=++generation,needsReader=!!carryUser;
        editUserId=null;carryUser=null;
        let user;
        try {user=await store.getCurrentUser({withCarryReader:needsReader});} catch {}
        if (!current(token) || document.hidden || rollToToday()) return;
        if (Number.isSafeInteger(user?.id) && user.id>0) {
          if (store.addNote || store.editNote || store.updateTask) editUserId=user.id;
          if (needsReader && user.carryReader) carryUser=user;
        }
      }
      renderDay();
    }
    function renderDay() {
      if (popup.hidden || editor || view === 'archive' || !day || rollToToday()) return;
      // A visibility change or reminder must not replace the locked Set button during readback.
      if ((saving || loading) && popup.querySelector('.tpHoCarryActions button[aria-busy=true]')) return;
      restoreStatus(!previewOpen);
      clearTimeout(dueTimer);
      const box=content.querySelector('.tpHoReminder');
      const saved=reminderForms.get(box),focus=box?.contains(document.activeElement);
      if (view==='day' && !previewOpen && !loading && !unseen) captureNewNotes(day);
      const scroll=content.querySelector('.tpHoEvents')?.scrollTop||0;
      popup.classList.toggle('tpHoWide',previewOpen && day.state==='open');
      content.classList.remove('tpHoCompact');
      side.replaceChildren();
      popup.classList.toggle('tpHoSplit',previewOpen && day.state==='open' && view==='day' && !expanded);
      const heading=el('h3',formatDate(selectedDate),'tpHoDate');
      content.replaceChildren(heading);
      if (view==='archiveDay' && !previewOpen) {
        const row=el('div',undefined,'tpHoRow tpHoArrows');
        const prev=action('‹',()=>openDay(shiftDate(selectedDate,-1),'archiveDay'));
        const next=action('›',()=>openDay(shiftDate(selectedDate,1),'archiveDay'));
        prev.setAttribute('aria-label','← Forrige dag');next.setAttribute('aria-label','Næste dag →');
        next.disabled=selectedDate>=today();
        row.append(prev,heading,next);
        content.replaceChildren(dateControl(selectedDate),weekStrip(selectedDate),row);
        if (day.savedMail || day.delivery) {
          const tabs=el('div',undefined,'tpHoRow tpHoFilters');
          for (const events of [true,false]) {
            const tab=action(events?'Hændelser':'Gemt mail',()=>{archiveEvents=events;renderDay();});
            tab.setAttribute('aria-label',tab.textContent);tab.setAttribute('aria-pressed',String(events===archiveEvents));
            if (events) tab.append(' ('+day.notes.filter(n=>!n.replyTo).length+')');
            tabs.append(tab);
          }
          content.append(tabs);
          if (!archiveEvents && day.state==='open') {
            const saved=day.savedMail;
            const when=new Date(saved.savedAt),opts={timeZone:'Europe/Copenhagen'};
            const stamp=when.toLocaleDateString('da-DK',{...opts,day:'numeric',month:'short'})+' kl. '+when.toLocaleTimeString('da-DK',{...opts,hour:'2-digit',minute:'2-digit'});
            const info=el('div',undefined,'tpHoRow tpHoDates');
            info.append(el('small','Gemt af '+saved.author+' · '+stamp),action('Åbn mailudkast',()=>{previewOpen=true;mail=null;refresh(true);renderDay();}));
            content.append(info);
            appendMail(content,saved,true);position();return;
          }
        }
      }
      if (view==='archiveDay' && !archiveEvents && day.state==='sent') {
        appendSent(content,day);
        return;
      }
      if (view==='archiveDay' && !archiveEvents && day.state==='outlook') {
        content.append(el('small',states.outlook));
        appendMail(content,day.delivery,true,true);
        appendSignature();
        outlookActions();
        return;
      }
      if (day.state!=='open') content.append(el('small',states[day.state] || 'Ukendt status'));
      const open = day.state === 'open', actions = el('div',undefined,'tpHoRow');
      const add=action('＋ Tilføj hændelse',()=>startEdit(null));
      add.className='tpHoPrimary';add.setAttribute('aria-label','Tilføj hændelse');
      if (open && !previewOpen) actions.append(add);
      actions.append(action(previewOpen?'Tilbage til hændelser':'Mailudkast',()=>{
        if (saving || rollToToday()) return;
        expanded=false;previewOpen=!previewOpen;mail=null;ownerId=null;status.textContent='';
        refresh(true);
        renderDay();
        content.querySelector('.tpHoActions button:last-child')?.focus();
      }));
      actions.classList.add('tpHoActions');
      const toggle=actions.lastElementChild;
      toggle.setAttribute('aria-label',toggle.textContent);
      if (!previewOpen) toggle.textContent='Mailudkast ↗';
      content.append(actions);
      if (open && previewOpen) {
        const info=el('div');info.append(el('h3','Mailudkast'),el('small','Kun dine mailrettelser · Kolleger kan skrive videre'));
        toggle.textContent='← Tilbage';toggle.className='tpHoBack';
        const dismiss=action('×',()=>toggle.click());
        dismiss.className='tpHoMailClose';dismiss.title='Luk mailudkast';dismiss.setAttribute('aria-label',dismiss.title);
        const head=el('div',undefined,'tpHoRow tpHoHead');head.append(info,toggle,dismiss);
        content.replaceChildren(head);
        if (view==='day' && selectedDate!==today()) content.append(el('p','Du redigerer stadig mailen for '+formatDate(selectedDate)+'.'));
        if (popup.classList.contains('tpHoSplit')) {
          const wide=action('Større visning ↗',()=>{expanded=true;renderDay();});wide.className='tpHoExpand';head.insertBefore(wide,toggle);
          const back=action('Mailudkast ↗',()=>toggle.click());back.setAttribute('aria-label','Tilbage til hændelser');back.title='Tilbage til hændelser';actions.append(add,back);
          side.append(heading,actions);appendNotes(side,day,true);
        }
      }
      if (!previewOpen) {
        if (day.state==='outlook') {
          content.append(el('p','Redigeringen er låst. '+day.delivery.requestedBy+' har klargjort mailen.'));
          if (ownerId && ownerId===day.delivery.requestedById) {
            const row=el('div',undefined,'tpHoRow');
            appendReopenAction(row,'Genåbn kladde',day.date,day.delivery.id);
            content.append(row);
          }
        } else if (day.state==='sent') {
          content.append(el('p','Overleveringen er registreret som sendt. Hændelserne er låst.'));
        }
        appendNotes(content,day,open);
        if (view==='day' && open) {
          const now=Date.now();
          const next=Math.min(...day.notes.map(n=>Date.parse(n.task?.remindAt)).filter(ms=>ms>now));
          if (Number.isFinite(next)) dueTimer=setTimeout(()=>{
            if (view==='day' && !previewOpen && !saving && !popup.hidden) renderDay();
          },Math.min(next-now+1,2147483647));
        }
        position();content.querySelector('.tpHoEvents').scrollTop=scroll;
        // A refresh may replace another card while a colleague is choosing a time.
        if (saved && !saved.input.disabled && saved.user===editUserId && view==='day' && open) {
          const note=day.notes.find(n=>n.id===saved.n.id);
          const bell=threadCard(saved.n.id)?.querySelector('.tpHoBell');
          if (bell && note && note.editId===saved.n.editId && note.task?.id===saved.n.task?.id)
            openReminder(bell,day,note,{value:saved.input.value,focus});
          else if (focus) status.textContent='Hændelsen er ændret. Kontrollér påmindelsen igen.';
        }
        if (view==='day' && !unseen && !loading) badge?.displayed(day,editUserId?{id:editUserId}:carryUser,badgeObservation);
        return;
      }
      if (!open && day.delivery) appendMail(content,day.delivery,true,day.state==='outlook');
      else if (mail) renderComposer();
      else content.append(el('p',loading?'Henter mailudkast …':'Mailudkastet er ikke tilgængeligt.'));
      if (mail || day.delivery) appendSignature();
      const bottom=content.querySelector('.tpHoBottom');if(bottom) content.append(bottom);
      if (day.state==='outlook') outlookActions();
      if (day.state==='sent' && day.delivery?.source==='manual-outlook') content.append(el('small','Bekræftet af afsender'));
      position();
    }
    async function refresh(force = false) {
      if (popup.hidden || saving) return;
      // Only a background tick can wait for visibility. Writes always get their own readback.
      if (!force && document.hidden) {
        if (typeof diagnostics!=='undefined') diagnostics.spSkip?.('handover','pending');
        return;
      }
      if (rollToToday() || view === 'archive') return;
      if (loading && !force) {
        if (typeof diagnostics!=='undefined') diagnostics.spSkip?.('handover','inflight');
        return;
      }
      const token = ++generation, date = selectedDate;
      lastViewRead = Date.now();
      loading = true;
      try {
        const observation=badge?.capture?.();
        const next = await store.getDay(date,{archive:view==='archiveDay' && !previewOpen});
        if (!current(token) || rollToToday()) return;
        if (next.date !== date || !Object.hasOwn(states,next.state)) throw Error();
        let nextMail = null, nextOwner=null, nextCarryUser=null, identityError=null, carryUserError=false;
        if (!manual || manual.date!==date || manual.revision!==next.revision) {
          manual={date,revision:next.revision,values:{},draft:{}};
        }
        if (previewOpen && next.state === 'open') {
          try {nextMail = await getMail(next,{...manual.values});} catch { /* note editing stays available */ }
        } else if (next.state==='outlook') {
          try {nextOwner=(await store.getCurrentUser()).id;} catch(error) {identityError=error;}
        }
        const needsReader=(!previewOpen || view==='day') && next.state==='open' && date===today() && next.notes.some(n=>!n.replyTo && n.carryForward);
        const canEdit=!previewOpen && next.state==='open' &&
          (store.addNote || ((store.editNote || store.updateTask) && view==='day' && date===today()));
        let nextEditUserId=null;
        if (needsReader || canEdit) {
          try {
            const user=await store.getCurrentUser({withCarryReader:needsReader});
            if (Number.isSafeInteger(user?.id) && user.id>0) {
              if (needsReader && user.carryReader) nextCarryUser=user;
              if (canEdit) nextEditUserId=user.id;
            }
          } catch {carryUserError=needsReader;}
        }
        if (!current(token)) return;
        const changed = !day || next.revision !== day.revision || next.state !== day.state || nextOwner!==ownerId ||
          nextEditUserId!==editUserId || nextCarryUser?.id!==carryUser?.id || nextCarryUser?.carryReader!==carryUser?.carryReader ||
          nextMail?.body !== mail?.body || nextMail?.complete !== mail?.complete ||
          JSON.stringify(nextMail?.mentions)!==JSON.stringify(mail?.mentions) ||
          JSON.stringify(nextMail?.format)!==JSON.stringify(mail?.format) ||
          nextMail?.subject !== mail?.subject || nextMail?.authorId !== mail?.authorId || nextMail?.signatureName !== mail?.signatureName ||
          nextMail?.sourceCounts?.created !== mail?.sourceCounts?.created || nextMail?.sourceCounts?.booked !== mail?.sourceCounts?.booked;
        if (previewOpen && changed && status.dataset.tone==='success') mailStatus('');
        day=next;mail=nextMail;ownerId=nextOwner;carryUser=nextCarryUser;editUserId=nextEditUserId;loading=false;
        badgeObservation=observation;
        if (identityError) status.textContent=readError(identityError);
        else if (carryUserError) status.textContent=carryIdentityError;
        else if ([readError(),accessError,carryIdentityError].includes(status.textContent)) status.textContent='';
        if (editor) {
          const blocked=draftBlocked(editor,day);
          editor.save.disabled=!!blocked;
          if (!identityError && blocked) status.textContent=blocked;
          else if ([lockedEditor,missingParent,finishedParent,accountEdit,expiredEdit,changedEdit,writingError({code:'HANDOVER_CLOSED'})].includes(status.textContent)) status.textContent='';
        } else if (changed || force) renderDay();
        return next;
      } catch(error) {
        if (current(token)) {
          restoreStatus();
          status.textContent=readError(error);
          if (!editor) {
            popup.classList.remove('tpHoSplit','tpHoWide');popup.style.height='';side.replaceChildren();day=null; mail=null; content.replaceChildren(action('Prøv igen',()=>{if(!loading)refresh(true);}));
            if (view==='archiveDay') content.append(dateListButton());
          }
        }
      } finally {if (current(token)) loading=false;}
    }
    function openDay(date,context='day') {
      if (saving || editor) return;
      // Repeated clicks while the same empty view is loading need only one read.
      if (loading && !day && view===context && selectedDate===date && !previewOpen) return;
      ++generation; loading=false; previewOpen=false; selectedDate=date || today(); day=null; mail=null;
      if (content.contains(document.activeElement)) (context==='day'?dayTab:archiveTab).focus();
      setView(context); content.replaceChildren(el('p','Henter overlevering …'));
      refresh(true);
    }
    function threadCard(id) {
      return Array.from(content.querySelectorAll('.tpHoEvents > article')).find(node=>node.dataset.noteId===id);
    }
    async function startEdit(replyTo,original=null) {
      if (!day || day.state!=='open' || editor || saving || rollToToday()) return;
      closeReminder();
      if (original && (previewOpen || view!=='day' || editBlocked(original,day))) return;
      let userId=editUserId || (previewOpen && mail?.authorId);
      if (!userId) {
        const token=generation;
        try {userId=(await store.getCurrentUser()).id;} catch {}
        if (!current(token) || editor || saving || day?.state!=='open' || rollToToday()) return;
      }
      if (!Number.isSafeInteger(userId) || userId<=0) {
        status.textContent='Din konto kunne ikke bekræftes. Kontrollér din konto, og prøv igen.';
        return;
      }
      editUserId=userId;
      if (previewOpen) {
        expanded=false;previewOpen=false;popup.classList.remove('tpHoWide','tpHoSplit');side.replaceChildren();
        if (rollToToday()) return;
        if (replyTo) renderDay();
      }
      const editedCard=()=>Array.from(content.querySelectorAll('article')).find(card=>card.dataset.noteId===original.id);
      const parent=original?editedCard():replyTo && threadCard(replyTo);
      if ((original||replyTo) && !parent) return;
      ++generation;loading=false;
      const prompt=original?(replyTo?'Redigér opfølgning':'Redigér hændelse'):(replyTo?'Hvad er opfølgningen?':'Hvad skal næste vagt vide?');
      const form=el('form'),label=el('label',prompt);
      const text=el('textarea');text.required=true;text.maxLength=original?12000:2000;label.append(text);
      if (!replyTo && !original) text.placeholder='Hvad er der sket? Hvad er aftalt? Skriv gerne hvem der følger op og hvornår, hvis noget stadig er åbent.';
      const mark=el('input');mark.type='checkbox';
      const important=el('label');important.append(mark,document.createTextNode('Vigtigt'));
      const save=el('button',original?'Gem ændringer':'Gem','tpHoPrimary');save.type='submit';
      const restoreTrigger=()=>original?editedCard()?.querySelector(':scope > .tpHoEdit'):replyTo && threadCard(replyTo)?.querySelector('.tpHoFollow');
      const cancel=action('Annuller',()=>{
        if (saving) return;
        editor=null;controls(false);status.textContent='';renderDay();
        (restoreTrigger() || content.querySelector('button:not(:disabled)'))?.focus();
      });
      const row=el('div',undefined,'tpHoRow');if (!original) row.append(important);
      let carry=null;
      if (!replyTo && !original) {
        const option=el('label');carry=el('input');carry.type='checkbox';
        option.append(carry,document.createTextNode(carryLabel));row.append(option);
      }
      row.append(save,cancel);
      const editDate=day.date;
      if (!parent) form.append(el('small',formatDate(editDate)));
      form.append(label);
      if (original?.important && !replyTo) form.append(el('small','Når du gemmer en ændring, skal dine kolleger markere Set igen. Dit eget Set tæller automatisk.'));
      form.append(row);
      if (carry) {
        const hint=el('small',carryHelp);hint.hidden=true;form.append(hint);
        function selectMode(chosen,other) {
          if (chosen.checked) other.checked=false;
          hint.textContent=mark.checked?importantHelp:carryHelp;
          hint.hidden=!mark.checked && !carry.checked;
        }
        mark.addEventListener('change',()=>selectMode(mark,carry));
        carry.addEventListener('change',()=>selectMode(carry,mark));
      }
      if (parent) {
        // Keep the thread readable while guarding the single unsaved edit against navigation.
        for (const control of content.querySelectorAll('button,input')) control.disabled=true;
        if (original) {
          parent.querySelector(':scope > .tpHoEdit').hidden=true;
          parent.querySelector(':scope > p').replaceWith(form);
        } else {
          parent.querySelector('.tpHoFollow').hidden=true;
          parent.append(form);
        }
      } else content.replaceChildren(form);
      const formatting=initHandoverFormatting(text,false,searchWorkers);
      if (original) formatting.loadNote(original);
      editor={form,formatting,save,replyTo,id:crypto.randomUUID(),original,userId};
      controls(false);status.textContent='';position();formatting.focus();
      if (parent) form.scrollIntoView({block:'nearest'});
      form.addEventListener('submit',async e=>{
        e.preventDefault();
        if (saving || editor?.form!==form || save.disabled || day?.state!=='open') return;
        const blocked=draftBlocked(editor,day);
        if (blocked) {save.disabled=true;status.textContent=blocked;return;}
        const note=formatting.value();
        if (!note?.text) {formatting.focus();return;}
        if (original && sameText(original,note)) {
          cancel.click();status.textContent='Ingen ændringer.';return;
        }
        // A failed request may already have reached the store. A retry sends the same event id.
        const entry=editor, payload=original
          ? {id:original.id,expectedUserId:original.authorId,expected:original,editId:entry.id,...note}
          : {id:entry.id,expectedUserId:entry.userId,...note,important:mark.checked,replyTo};
        if (!original && !replyTo && (mark.checked || carry?.checked)) payload.carryForward=true;
        controls(true); ++generation;loading=false;
        try {
          const saved=original?await store.editNote(editDate,payload):await store.addNote(editDate,payload);
          if (saved?.date!==editDate || !Array.isArray(saved.notes)) throw Error();
          if (original) {
            const matches=saved.notes.filter(n=>n.id===original.id),updated=matches[0];
            if (matches.length!==1 || updated.authorId!==original.authorId || updated.replyTo!==original.replyTo
              || updated.editId!==entry.id || !updated.editedAt || !sameText(updated,note)) throw Error();
          } else if (!saved.notes.some(n=>n.id===entry.id && (!payload.carryForward || n.carryForward===true))) throw Error();
          day=saved; mail=null; editor=null; previewOpen=false;
          if (!original && !replyTo) unseen=false;
          controls(false); status.textContent=original?'Ændringerne er gemt.':'Gemt i fælles kladde.';
          if (rollToToday()) status.textContent='Gemt i overleveringen for '+formatDate(editDate)+'.';
          else {
            renderDay();
            await refresh(true);
            if ((original||replyTo) && !editor && !popup.hidden) restoreTrigger()?.focus();
          }
        } catch(error) {
          status.textContent=writingError(error);controls(false);
          if (error?.code==='HANDOVER_FORBIDDEN') {
            entry.save.disabled=true;
            status.textContent=accountEdit;
          }
          if (original) {
            if (error?.code==='HANDOVER_CONFLICT') status.textContent=changedEdit;
            if (error?.code==='HANDOVER_DATE') status.textContent=expiredEdit;
          }
          if (error?.code==='HANDOVER_CLOSED' || (!original && replyTo && error?.code==='HANDOVER_CONFLICT')) {
            entry.save.disabled=true;refresh(true);
          }
        }
      });
    }
    // A request belongs to a single explicit click, never to the work date.
    let lastDispatch=null, sendPause=null;
    function paused(author,date) {
      return !!sendPause && sendPause.author===author && sendPause.date===date && performance.now()<sendPause.until;
    }
    const dispatchTitle=sender?.queueOnly?'Gem og send fra vikar@ajourcare.dk til samme adresse':'Gem og send fra din arbejdsmail til vikar@ajourcare.dk';
    function paintSendButton(direct,save,author,date) {
      if (!direct.isConnected || saving) return;
      const locked=paused(author,date);
      const show=locked && sendPause.confirmed && sendPause.id===day?.savedMail?.id && !drafts.has(date);
      direct.disabled=save.disabled || locked;
      direct.textContent=show?'✓ Gemt til afsendelse':'Gem og send';
      direct.classList.toggle('tpHoQueued',show);
      direct.title=show?'Mailen ligger i kø til Outlook.':dispatchTitle;
      if (locked) {
        const pause=sendPause;
        setTimeout(()=>{
          if (pause===sendPause && direct.isConnected && !saving) paintSendButton(direct,save,author,date);
        },Math.max(1,Math.ceil(pause.until-performance.now())));
      }
    }
    function dispatchInfo(feedback,author,date) {
      if (!sender || lastDispatch?.authorId!==author || lastDispatch.date!==date) return;
      if (sender.queueOnly && lastDispatch.state==='Queued') return;
      const area=el('div',undefined,'tpHoRow tpHoDispatch');
      area.setAttribute('aria-atomic','true');
      const reasons={
        changed:'Overleveringen er ændret. Kontrollér det nye udkast, før du sender.',
        account:'Din arbejdskonto kunne ikke bekræftes som afsender. Kontrollér din konto i Microsoft 365.',
        read:'Et opslag i SharePoint mislykkedes. Tjek forbindelsen, og prøv igen.',
        setup:'Opsætningen af sendekøen skal kontrolleres.',
        date:'Arbejdsdagen er skiftet. Kontrollér datoen i arkivet.',
        format:'Kontrollér mailens formatering, eller kopiér teksten til Outlook.'
      };
      const labels={
        NotQueued:'Mailen er gemt, men kom ikke i kø. '+(Object.hasOwn(reasons,lastDispatch.reason)?reasons[lastDispatch.reason]:'Kontrollér konto og opsætning.'),
        Queued:'Mailen er i kø. Vent med at ændre den, til Outlook har svaret.',
        Processing:'Afsendelsen behandles. Vent med at ændre mailen.',
        Accepted:'Outlook har accepteret mailen. Modtagelsen er ikke bekræftet.',
        Rejected:'Afsendelsen blev afvist. Kontrollér den gemte mail.',
        Unknown:sender.queueOnly?'Uafklaret afsendelse. Tjek vikarindbakken, før du sender igen.':'Uafklaret afsendelse. Tjek Sendt post, før du sender igen.'
      };
      function paint(receipt) {
        area.dataset.tone=['NotQueued','Rejected'].includes(receipt.state)?'error':
          receipt.state==='Unknown'?'warning':receipt.state==='Accepted'?'success':'info';
        if (['error','warning'].includes(area.dataset.tone)) area.setAttribute('role','alert');
        else {area.removeAttribute('role');area.setAttribute('aria-live','polite');}
        const other=receipt.mailId!==day?.savedMail?.id || drafts.has(date);
        area.hidden=other && (['Accepted','Rejected'].includes(receipt.state) ||
          (receipt.state==='NotQueued' && receipt.mailId!==day?.savedMail?.id));
        if (area.hidden) {area.replaceChildren();return;}
        area.replaceChildren(el('small',(other?'Tidligere mail · ':'')+(labels[receipt.state] || labels.Unknown)));
        if (!sender.queueOnly && receipt.id && !['Accepted','Rejected'].includes(receipt.state)) {
          const check=action('Tjek status',async()=>{
            if (saving || check.disabled) return;
            check.disabled=true;
            const result=await sender.check(receipt).catch(()=>({...receipt,state:'Unknown'}));
            if (receipt!==lastDispatch || !area.isConnected || saving || mail?.authorId!==author) return;
            lastDispatch=result;paint(result);position();
          });
          area.append(check);
        }
      }
      paint(lastDispatch);feedback.prepend(area);
      return ()=>paint(lastDispatch);
    }
    function offerDispatch(direct,save,row,author,date,feedback) {
      if (!sender || !author || view!=='day' || date!==today() || !mail.signatureName) return;
      const refreshStatus=dispatchInfo(feedback,author,date);
      const buttons=save.parentElement;
      let confirmation;
      // Reserve the rightmost slot before the asynchronous eligibility check.
      // Never replace a visible Save or Copy target with the Send action.
      if (sender.queueOnly) {
        buttons.classList.add('tpHoSendButtons');
        buttons.setAttribute('aria-live','polite');
        // Report the confirmed write now. A slow eligibility check must neither
        // hide the acknowledgement nor enable another send without approval.
        if (paused(author,date) && sendPause.confirmed && sendPause.id===day?.savedMail?.id && !drafts.has(date)) {
          confirmation=el('button','✓ Gemt til afsendelse','tpHoQueued');
          confirmation.type='button';confirmation.disabled=true;
          confirmation.title='Mailen ligger i kø til Outlook.';
          buttons.append(confirmation);
          setTimeout(()=>confirmation.remove(),Math.max(1,Math.ceil(sendPause.until-performance.now())));
        }
      }
      sender.enabled(author).then(ok=>{
        if (!ok || !row.isConnected || saving || !previewOpen || view!=='day' ||
            selectedDate!==date || date!==today() || mail?.authorId!==author) return;
        const signature=content.querySelector('.tpHoSignature');
        if (!signature) return;
        const senderName=el('div');
        senderName.append(el('p','Venlig hilsen'),el('strong',mail.signatureName));
        const sendRow=el('div',undefined,'tpHoRow tpHoDirect');
        const recipient=el('div');
        recipient.append(el('strong',sender.queueOnly?'Fra og til vikar@ajourcare.dk':'Til vikar@ajourcare.dk'),
          el('p',sender.queueOnly?'Dit navn står i underskriften':'Uden din normale Outlook-signatur'));
        direct.disabled=save.disabled;
        sendRow.append(recipient);
        if (sender.queueOnly) {
          save.classList.remove('tpHoPrimary');
          confirmation?.remove();
          buttons.append(direct);
          paintSendButton(direct,save,author,date);
        } else sendRow.append(direct);
        signature.replaceChildren(senderName,sendRow);
        position();
      }).catch(()=>{ /* Copy and save remain available without a personal flow. */ });
      return ()=>{
        confirmation?.remove();
        refreshStatus?.();
        if (sender.queueOnly) paintSendButton(direct,save,author,date);
      };
    }
    function includesFinished(record,ids) {
      if (!ids || !record.notes?.some(n=>n.task?.finishedAt)) return false;
      const selected=new Set(ids);
      return record.notes.some(n=>n.task?.finishedAt && selected.has(n.id));
    }
    function showPrevious(button,versions) {
      const dialog=el('dialog',undefined,'tpHoPrior');
      dialog.setAttribute('aria-label','Tidligere mailtekst');
      const body=el('p',versions.join('\n\n—— Tidligere udkast ——\n\n'));
      body.tabIndex=0;
      dialog.append(el('h3','Tidligere mailtekst'),el('small','Kun til sammenligning. Denne tekst sendes ikke.'),
        body,action('Tilbage til nyt udkast',()=>dialog.close()));
      dialog.addEventListener('keydown',e=>{if(e.key==='Escape') e.stopPropagation();});
      dialog.addEventListener('close',()=>{dialog.remove();if(button.isConnected)button.focus();});
      content.append(dialog);dialog.showModal();
    }
    function renderComposer() {
      const date=selectedDate, saved=day.savedMail, author=mail.authorId;
      const verified=Number.isSafeInteger(author) && author>0;
      const active=handoverMailNotes(day.notes);
      const currentEdits=new Map(active.filter(n=>n.editId).map(n=>[n.id,n.editId]));
      let draft=drafts.get(date);
      if (author && draft && draft.author!==author) {drafts.delete(date);draft=null;}
      // Free text cannot be safely divided by matching names or timestamps.
      // Start clean and keep any superseded text separate from the outgoing body.
      const stale=includesFinished(day,verified && draft?draft.ids:saved?.noteIds);
      if (!draft || !verified || stale) {
        const previous=stale && verified ? [...(draft?.previous || [])] : [];
        if (stale && verified && (!previous.length || draft?.modified)) {
          const text=draft ? draft.tools.value()?.text ?? draft.tools.rich.innerText : saved.body;
          if (text && previous[0]!==text) previous.unshift(text);
        }
        const holder=el('div'), label=el('label','Mailtekst'), text=el('textarea');
        text.maxLength=48000;label.append(text);holder.append(label);
        const tools=initHandoverFormatting(text,true);
        const base=stale?mail:saved || mail;
        appendMailBody(tools.rich,base.body,base.format,false,base.mentions);styleMail(tools.rich,mail.blocks);
        draft={tools,author,baseId:verified && draft?draft.baseId:saved?.id,ids:new Set(base.noteIds || active.map(n=>n.id)),
          edits:base===saved?new Map(saved.noteEdits):currentEdits,
          previous,review:previous.length>0,
          counts:mail.lines?.find(l=>/^(Der er oprettet |Oprettede )/.test(l.text))?.text};
        if (draft.review) drafts.set(date,draft);
      }
      const {rich,bar,status:hint}=draft.tools;
      draft.tools.setDisabled(!verified);
      for (const button of bar.querySelectorAll('button')) button.disabled=!verified;
      const changed=saved?.id!==draft.baseId;
      const added=active.filter(n=>!draft.ids.has(n.id));
      const removed=[...draft.ids].some(id=>!active.some(n=>n.id===id));
      const revised=active.some(n=>draft.ids.has(n.id) && draft.edits.get(n.id)!==n.editId);
      const stats=mail.lines?.find(l=>/^(Der er oprettet |Oprettede )/.test(l.text))?.text;
      let blocked=changed || !!added.length || removed || revised || !verified || draft.review;
      const row=el('div',undefined,'tpHoRow'), notice=el('div',undefined,'tpHoRow');
      let updateReceipt;
      const dirty=()=>{
        const first=!drafts.has(date);
        draft.modified=true;
        if (verified) drafts.set(date,draft);
        if (first) updateReceipt?.();
        mailStatus(unsavedMail);
      };
      rich.oninput=dirty;
      const save=action('Gem overlevering',()=>saveDraft(draft));
      save.className='tpHoPrimary';
      const copy=action('Kopiér mailtekst',()=>{
        const value=draft.tools.value();
        if (value?.text) copyMail(value.text,rich,value.format,value.mentions);
      });
      save.disabled=blocked || !mail.complete || !mail.body?.trim() || !mail.subject?.trim();
      copy.disabled=draft.review || (!!added.length && !changed);
      row.classList.add('tpHoFoot');
      const buttons=el('div',undefined,'tpHoRow');buttons.style.margin='0';buttons.append(copy,save);
      row.append(el('small','Mailen kan redigeres frit'),buttons);
      const reset=action('Hent seneste mail',()=>{
        if (drafts.has(date) && !window.confirm('Erstat dine egne rettelser med den senest gemte mail?')) return;
        drafts.delete(date);renderDay();
      });
      if (draft.previous.length) {
        if (draft.review && !changed) notice.append(el('small','En opgave er afsluttet. Det nye udkast indeholder kun åbne opgaver. Tjek dine egne tilføjelser.'));
        notice.append(action('Vis tidligere tekst',e=>showPrevious(e.currentTarget,draft.previous)));
        if (draft.review && !changed) notice.append(action('Brug nyt udkast',()=>{
          draft.review=false;dirty();renderDay();
        }));
      }
      if (changed) notice.append(el('small','En kollega har gemt en nyere mail. Kopiér dine rettelser først.'),reset);
      else if (!draft.review && revised && verified) {
        notice.append(el('small','En hændelse er redigeret. Erstat hele mailteksten, eller ret den selv og bekræft.'),
          action('Hent opdateret tekst',()=>{
            if (!window.confirm('Erstat hele mailteksten med dagens opdaterede hændelser? Egne tilføjelser i mailen bliver fjernet.')) return;
            rich.replaceChildren();
            appendMailBody(rich,mail.body,mail.format,false,mail.mentions);
            styleMail(rich,mail.blocks);
            draft.ids=new Set(active.map(n=>n.id));
            draft.edits=currentEdits;
            dirty();renderDay();
          }),
          action('Tekst gennemgået',()=>{draft.edits=currentEdits;dirty();renderDay();}));
      }
      else if (!draft.review && added.length) {
        const newIds=new Set(added.map(n=>n.id));
        const blocks=(mail.blocks || []).filter(block=>newIds.has(block.id));
        notice.append(el('small',added.length+' nye hændelser eller opfølgninger.'));
        if (blocks.length===added.length) notice.append(action('Indsæt nye',()=>{
          for (const block of blocks) {
            const frag=document.createDocumentFragment();
            const parent=Array.from(rich.children).filter(n=>n.dataset.root===block.root).at(-1);
            const reply=block.root && block.root!==block.id;
            const heading=block.carried?'Videreført':'I dag';
            if (!(reply && parent) && !Array.from(rich.children).some(n=>n.textContent===heading)) {
              frag.append(el('span',heading,'tpHoSubtitle'),'\n\n');
            }
            if (reply && !parent) {
              const root=active.find(n=>n.id===block.root);
              frag.append('Opfølgning på '+(root?.author || 'hændelse')+' · '+(root?.text||'').slice(0,90),'\n');
            }
            for (const line of block.lines) {
              const span=el('span');appendMailBody(span,line.text,line.format,false,line.mentions);
              span.className=line===block.lines[0]?'tpHoBy':'tpHoLine';
              if (reply) span.classList.add('tpHoReply');
              if (block.carried) span.classList.add('tpHoOld');
              if (block.root) span.dataset.root=block.root;
              frag.append(span,'\n');
            }
            const anchor=Array.from(rich.children).find(n=>n.textContent==='Rigtig god vagt' || (!block.carried && n.textContent==='Videreført'));
            if (reply && parent) parent.after('\n',frag);
            else if (anchor) anchor.before(frag,'\n');else rich.append('\n\n',frag);
            draft.ids.add(block.id);
            if (currentEdits.has(block.id)) draft.edits.set(block.id,currentEdits.get(block.id));
          }
          dirty();renderDay();
        }));
      } else if (!draft.review && removed) notice.append(el('small','En hændelse er fjernet eller set af alle. Kontrollér teksten.'),
        action('Tekst gennemgået',()=>{draft.ids=new Set(active.map(n=>n.id));dirty();renderDay();}));
      if (!verified) notice.append(el('small','Din konto kan ikke bekræftes. Kontrollér Microsoft 365.'),action('Kontrollér konto',()=>refresh(true)));
      const countLine=Array.from(rich.children).find(n=>/^(Der er oprettet (?:\d+|…) vagt(?:er)? og booket (?:\d+|…)(?: vagt(?:er)? i dag)?\.|Oprettede (?:\d+|ukendt) · Bookede (?:\d+|ukendt))$/.test(n.textContent));
      if (verified && manual?.applyCounts) {
        manual.applyCounts=false;
        if (stats && countLine) {
          countLine.textContent=stats;styleCounts(countLine);draft.counts=stats;
          if (saved) dirty();
        } else if (stats && !rich.textContent.includes(stats)) {
          status.textContent='Linjen med vagttal er redigeret. Ret tallene i mailteksten.';
        }
      }
      if (stats && !rich.textContent.includes(stats)) {
        notice.append(el('small','Kontrollér vagttal. '+stats));
        if (countLine && mail.complete && !blocked && draft.confirmedCounts!==stats) {
          const previousLine=countLine.textContent;
          blocked=true;
          save.disabled=true;
          notice.append(action('Opdatér vagttal',()=>{
            if (rich.contains(countLine) && countLine.textContent===previousLine) {
              countLine.textContent=stats;styleCounts(countLine);
            }
            dirty();renderDay();
          }),action('Behold mine tal',()=>{draft.confirmedCounts=stats;dirty();renderDay();}));
        }
      }
      const bottom=el('div',undefined,'tpHoBottom'),feedback=el('div',undefined,'tpHoFeedback');
      notice.setAttribute('aria-live','polite');
      feedback.append(status,hint,notice);
      bottom.append(feedback,row);
      const direct=action('Gem og send',event=>{
        if (event.isTrusted && !direct.disabled && !save.disabled && direct.isConnected &&
            view==='day' && date===today() && date===selectedDate) saveDraft(draft,true);
      });
      direct.className='tpHoPrimary';
      direct.title=dispatchTitle;
      manualFields(save,blocked,direct);
      const subject=el('div',undefined,'tpHoSubject');subject.append(el('small','Emne'),saved?.subject || mail.subject);
      notice.classList.add('tpHoNotice');content.append(subject,bar,rich,bottom);
      updateReceipt=offerDispatch(direct,save,row,author,date,feedback);
    }
    async function saveDraft(draft,dispatch=false) {
      if (saving || draft.review || !previewOpen || !mail?.complete || !draft.tools.rich.isConnected || draft.author!==mail.authorId) return;
      const value=draft.tools.value();
      if (!value?.text) {mailStatus('Skriv en mailtekst før du gemmer.','error');return;}
      const date=selectedDate;
      if (dispatch && (!sender || view!=='day' || date!==today() || day.state!=='open' || (sender.queueOnly && paused(draft.author,date)))) return;
      if (dispatch && (value.format?.length>1000 || value.mentions?.length>1000)) {
        mailStatus('For mange formateringer til direkte afsendelse. Kopiér mailteksten eller forenkl formateringen.','error');return;
      }
      const attempt={id:crypto.randomUUID(),revision:day.revision,authorId:draft.author,
        subject:day.savedMail?.subject || mail.subject,body:value.text};
      if (value.format) attempt.format=value.format;
      if (value.mentions) attempt.mentions=value.mentions;
      const confirmed=record=>{
        const m=record?.savedMail;
        return record?.date===date && m?.id===attempt.id && m.authorId===attempt.authorId &&
          m.body===attempt.body && m.subject===attempt.subject &&
          JSON.stringify(m.mentions||[])===JSON.stringify(attempt.mentions||[]) && JSON.stringify(m.format||[])===JSON.stringify(attempt.format||[]);
      };
      controls(true);++generation;loading=false;draft.tools.setDisabled(true);
      for (const node of content.querySelectorAll('button,input')) node.disabled=true;
      mailStatus('Gemmer …');
      if (dispatch && sender.queueOnly) {
        const active=content.querySelector('.tpHoSendButtons button:last-child');
        if (active) active.textContent='Gemmer …';
      }
      let error, accepted;
      try {accepted=await store.saveMail(date,attempt);}
      catch(e) {error=e;}
      if (confirmed(accepted) && accepted.state==='open' &&
          (!handoverMailIsCurrent(accepted,accepted.savedMail) ||
           !handoverMailIsCurrent(accepted,{noteIds:[...draft.ids],noteEdits:draft.edits}))) {
        const closed=includesFinished(accepted,draft.ids);
        controls(false);draft.tools.setDisabled(false);
        // Keep the author's editor and the exact notes they saw. The composer
        // offers a review, insertion or a new draft for completed tasks.
        draft.baseId=attempt.id;
        drafts.set(date,draft);lastDispatch=null;
        await refresh(true);
        if (previewOpen && selectedDate===date && day) mailStatus(closed
          ? 'En opgave blev afsluttet under gemningen. Mailen blev gemt, men er ikke sendt.'
          : 'Overleveringen blev ændret under gemningen. Mailen er ikke sendt. Kontrollér udkastet.','warning');
        return;
      }
      if (dispatch && confirmed(accepted) && accepted.state==='open') {
        status.textContent='Gemt i arkivet. Opretter afsendelse …';
        try { lastDispatch=await sender.enqueue(date,accepted.savedMail,accepted.revision); }
        catch { lastDispatch={date,authorId:draft.author,state:'Unknown'}; }
        if (sender.queueOnly && ['Queued','Unknown'].includes(lastDispatch.state)) {
          // A write can succeed even when its readback fails. Pause both cases.
          sendPause={author:draft.author,date,id:lastDispatch.mailId,confirmed:lastDispatch.state==='Queued',
            until:performance.now()+3000};
        }
      }
      controls(false);draft.tools.setDisabled(false);
      if (confirmed(accepted)) {
        drafts.delete(date);day=accepted;if(manual)manual.revision=accepted.revision;
        if (dispatch && lastDispatch?.state==='NotQueued' && lastDispatch.reason==='changed') {
          // A colleague changed the day during the last check. Never expose the
          // stale copy as ready or retry the write. Fetch the new draft first.
          draft.baseId=attempt.id;
          drafts.set(date,draft);
          mailStatus('Henter det opdaterede udkast …');
          const currentDay=await refresh(true);
          if (currentDay && previewOpen && selectedDate===date && !popup.hidden) {
            mailStatus(currentDay.savedMail?.id===attempt.id ? '' :
              'Mailen kom ikke i kø. En anden version er nu gemt. Kontrollér teksten.','error');
          }
          return;
        }
        renderDay();
        if (dispatch && accepted.state==='open') mailStatus(sender.queueOnly && lastDispatch?.state==='Queued'?'Mailen er gemt og lagt i kø til Outlook.':'','success');
        else mailStatus('Gemt i arkivet. Mailen er ikke sendt.','success');
        return;
      }
      const read=refresh(true),token=generation;
      const fresh=await read;
      if (!current(token) || !fresh) return;
      if (confirmed(fresh)) {
        drafts.delete(date);renderDay();mailStatus('Gemt i arkivet. Mailen er ikke sendt.','warning');
      } else mailStatus(error?.code==='HANDOVER_FULL'?'Mailen fylder for meget. Forkort den eller kopiér teksten. Hændelserne er bevaret.':writingError(error),'error');
    }
    function sentReceipt(record,id,userId) {
      const d=record.delivery;
      return record.state==='sent' && d?.id===id && d.requestedById===userId &&
        d.receipt==='manual-outlook' && !!d.finishedAt;
    }
    async function reconcileOutlook(date,error,describe) {
      if (popup.hidden || selectedDate!==date || view==='archive') return;
      const read=refresh(true), token=generation;
      const record=await read;
      if (!current(token) || selectedDate!==date || editor) return;
      if (status.textContent===accessError || readError(error)===accessError || error?.causeCode==='HANDOVER_ACCESS') {
        status.textContent=accessError;
        return;
      }
      if (!record) return;
      if (error?.code && error.code!=='HANDOVER_UNCONFIRMED') {status.textContent=writingError(error);return;}
      status.textContent=describe(record) || (error?writingError(error):'Overleveringens status er ændret.');
    }
    function link(label,url) {
      const a=el('a',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;
    }
    async function copyMail(body, container, format, mentions) {
      // A late clipboard reply must not replace feedback from a newer Set click.
      const sequence=setSequence;
      const canReport=()=>sequence===setSequence && container.isConnected && !popup.hidden;
      const rich=el('div');
      appendMailBody(rich,body,format,true,mentions);
      for (const link of rich.querySelectorAll('a')) {
        link.removeAttribute('contenteditable');delete link.dataset.workerId;delete link.dataset.workerName;
      }
      try {
        const data = new ClipboardItem({'text/plain':new Blob([body],{type:'text/plain'}),
          'text/html':new Blob([rich.outerHTML],{type:'text/html'})});
        await navigator.clipboard.write([data]);
        if (canReport()) mailStatus('Mailtekst kopieret med formatering.','success');
        return;
      } catch { /* Some browsers allow only plain text. */ }
      try {
        await navigator.clipboard.writeText(body);
        if (canReport()) mailStatus('Mailtekst kopieret som ren tekst.','success');
      } catch {
        if (!canReport()) return;
        const selection=window.getSelection(), range=document.createRange();
        range.selectNodeContents(container);selection.removeAllRanges();selection.addRange(range);
        status.textContent='Mailteksten er markeret. Kopiér den med Ctrl+C eller via browserens menu.';
      }
    }
    function outlookActions() {
      const delivery=day.delivery;
      if (!delivery) return;
      content.append(el('p','Klargjort af '+delivery.requestedBy+'.'));
      if (!ownerId || ownerId!==delivery.requestedById) return;
      const body=content.querySelector('.tpHoMail .tpHoCopy');
      const actions=el('div',undefined,'tpHoRow');
      actions.append(action('Kopiér mailtekst',()=>copyMail(body.textContent,body,delivery.format,delivery.mentions)));
      actions.append(link('Åbn Kladder i Outlook','https://outlook.office.com/mail/drafts/'));
      content.append(el('p','En ny Outlook-kladde har vikar@ajourcare.dk som modtager. Kontrollér modtageren og afsenderen. Indsæt mailteksten over din egen signatur. Hvis signaturen mangler, vælg din signatur i Outlook, før du sender.'),actions);
      content.append(link('Kontrollér Sendt post i Outlook','https://outlook.office.com/mail/sentitems/'));
      const finish=el('div',undefined,'tpHoRow'), date=day.date;
      finish.append(action('Jeg har sendt mailen',()=>finishMail(true,date,delivery.id)));
      appendReopenAction(finish,'Annuller klargøring',date,delivery.id);
      content.append(finish);
    }
    function appendReopenAction(row,label,date,id) {
      const reopen=action(label,()=>{
        const cancel=action('Fortryd',()=>{
          renderDay();
          Array.from(content.querySelectorAll('button')).find(b=>b.textContent===label)?.focus();
        });
        row.replaceChildren(el('p','Kontrollér Sendt post i Outlook. Genåbn kun kladden, hvis mailen ikke er sendt.'),
          action('Jeg har ikke sendt mailen',()=>{if (row.isConnected) finishMail(false,date,id);}),cancel);
        cancel.focus();
      });
      row.append(reopen);
    }
    async function finishMail(sent,date,id) {
      if (saving || rollToToday() || day?.state!=='outlook' || day.date!==date || day.delivery?.id!==id ||
          !ownerId || ownerId!==day.delivery.requestedById) return;
      const userId=ownerId;
      let writeError;
      controls(true);++generation;loading=false;
      for (const el of content.querySelectorAll('button,input')) el.disabled=true;
      try {
        const result=sent?await store.confirmOutlook(date,{id}):await store.cancelOutlook(date,{id});
        if (result?.date!==date || !Object.hasOwn(states,result.state) ||
            (sent && (result.state!=='sent' || result.delivery?.id!==id))) throw Error();
        day=result;mail=null;ownerId=null;previewOpen=sent;controls(false);
        status.textContent='';
        renderDay();
      } catch(error) {
        writeError=error;controls(false);
      }
      await reconcileOutlook(date,writeError,record=>{
        if (sent && sentReceipt(record,id,userId)) return 'Afsendelsen er bekræftet.';
        if (!sent && record.state==='open' && (!writeError ||
            record.outlookCancellations?.some(entry=>entry.id===id && entry.byId===userId))) {
          if (previewOpen) {previewOpen=false;mail=null;renderDay();}
          return 'Kladden er genåbnet.';
        }
      });
    }
    function safeReportLink(value) {
      if (typeof value !== 'string') return null;
      try {
        const url=new URL(value), site=new URL(TP_MAIL_PUSH.spSite);
        if (url.protocol!=='https:' || url.username || url.password || url.port) return null;
        const base=site.pathname.replace(/\/$/,'').toLowerCase(), path=url.pathname.toLowerCase();
        if ((url.origin===site.origin && (path===base || path.startsWith(base+'/'))) ||
          ['outlook.office.com','outlook.cloud.microsoft','outlook.office365.com'].includes(url.hostname)) return url.href;
      } catch { /* No link for unknown destinations. */ }
      return null;
    }
    function dailyArchiveLink(token) {
      const a=link('Søg efter tidligere overleveringer i fælles indbakke','https://outlook.office.com/mail/vikar@ajourcare.dk/inbox/');
      if (getDailyArchiveUrl) Promise.resolve().then(()=>getDailyArchiveUrl()).then(value=>{
        const url=safeReportLink(value);
        if (current(token) && url) {a.href=url;a.textContent='Åbn OVERLEVERINGSMAIL i Outlook';}
      }).catch(()=>{ /* The shared inbox remains available. */ });
      return a;
    }
    function appendSent(target,record) {
      target.append(el('small',states.sent));
      if (record.closedAt) {
        const stamp=new Date(record.closedAt).toLocaleString('da-DK',{timeZone:'Europe/Copenhagen',dateStyle:'short',timeStyle:'short'});
        const evidence=record.delivery?.source==='manual-outlook'?'Bekræftet af afsender':'Sendt';
        target.append(el('p',[evidence+' '+stamp,record.closedBy].filter(Boolean).join(' · ')));
      }
      appendMail(target,record.delivery,true);
    }
    async function latest() {
      if (saving || editor) return;
      const token=++generation;loading=false;setView('archive');
      archiveTab.focus();
      content.replaceChildren(el('p','Henter seneste overlevering …'));
      try {
        const record=await store.getLatestClosed(undefined,true);
        if (!current(token)) return;
        content.replaceChildren(action('Tilbage til arkiv',()=>openArchive()));
        if (record?.state==='open' && record.savedMail) {openDay(record.date,'archiveDay');return;}
        if (record?.state==='sent') {
          content.append(el('h3',formatDate(record.date)));
          appendSent(content,record);
        }
        else content.append(el('p','Ingen overlevering sendt fra panelet endnu.'));
        content.append(dailyArchiveLink(token));
      } catch(error) {
        if(current(token)){content.replaceChildren(action('Prøv igen',latest),dailyArchiveLink(token));status.textContent=readError(error);}
      }
    }
    async function openArchive() {
      if (saving || editor) return;
      const token=++generation;loading=false;setView('archive');archiveTab.focus();
      content.replaceChildren(action('Læs seneste overlevering',latest));
      const daily=el('section',undefined,'tpHoEvents');
      const latestLink=content.firstChild;
      const title=el('div',undefined,'tpHoRow tpHoDates');title.append(el('h3','Daglige overleveringer'),latestLink);
      content.append(title,weekStrip(previousWorkday()),dateControl(),daily,dailyArchiveLink(token));
      async function list(before,more) {
        if (more) more.disabled=true;
        try {
          const records=await store.listDays({before,limit:12});
          if (!current(token)) return;
          more?.remove();
          if (!records.length && !before) daily.append(el('p','Ingen overleveringer i arkivet.'));
          for (const record of records) {
            const row=action(formatDate(record.date),()=>openDay(record.date,'archiveDay'));
            row.className='tpHoArchiveDate';
            row.append(el('small',record.state==='open'?(record.savedMail?'Gemt mail':'Kladde'):states[record.state]));
            daily.append(row);
          }
          if (records.length===12) {
            const next=action('Vis ældre overleveringer',()=>list(records[records.length-1].date,next));
            daily.append(next);
          }
        } catch(error) {if(current(token)){status.textContent=readError(error);if(more)more.disabled=false;}}
      }
      list();
    }
    button.addEventListener('click',()=>{
      if (!popup.hidden) {hide();return;}
      popup.hidden=false;button.setAttribute('aria-expanded','true');
      position();window.addEventListener('resize',position);
      window.addEventListener('focus',rollToToday);
      document.addEventListener('visibilitychange',onDayVisibility);
      if (typeof ResizeObserver==='function') {observer=new ResizeObserver(position);observer.observe(dock);}
      if (editor) {recheckEditor();editor.formatting.focus();}
      else {openDay(today());dayTab.focus();}
      timer=setInterval(()=>refresh(),30000);
    });
    popup.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();hide();}});
    button.addEventListener('keydown',e=>{if(e.key==='Escape' && !popup.hidden)hide();});
  }

// All HTML comes from read-only source adapters. Never execute scripts or click
// links from parsed documents. A login page or unknown shape is a failed read.
function requirePilotSource(ok) {
  if (!ok) throw new Error('Unconfirmed Temponizer source');
}

async function readPilotBookingDocument(date, request=fetch) {
  requirePilotSource(typeof date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(date));
  const stamp=new Date(date+'T00:00:00Z');
  requirePilotSource(Number.isFinite(stamp.getTime()) && stamp.toISOString().slice(0,10)===date);
  const url='https://ajourcare.temponizer.dk/index.php?page=vis_vagter_booket_idag&dato='+date;
  const response=await request(url,{mode:'same-origin',credentials:'same-origin',redirect:'error',
    cache:'no-store',signal:AbortSignal.timeout(30000)});
  requirePilotSource(response.ok && response.status===200 && !response.headers.has('Content-Range') &&
    !response.redirected && response.url===url &&
    /^text\/html(?:\s*;|$)/i.test(response.headers.get('Content-Type')||''));
  const document=new DOMParser().parseFromString(await response.text(),'text/html');
  return {date,document};
}

function parsePilotBookings(doc) {
  const panels=doc.querySelectorAll('#themaincontent');
  requirePilotSource(panels.length===1 && !doc.querySelector('#password'));
  const tables=panels[0].querySelectorAll('table.vagtlist');
  requirePilotSource(tables.length===1);
  for (const control of panels[0].querySelectorAll('a,button,input,select,[role="button"],[rel="next"]'))
    requirePilotSource(control.closest('tr[id^="vagtrow_booket_"]'));
  const [header,...rows]=tables[0].rows;
  requirePilotSource(header);
  const labels=Array.from(header.cells,c=>c.textContent.trim());
  if (labels.join('|')==='Dato|Tidsrum|Timer|Uddannelse|Vikar|Kunde' && rows.length===1 &&
      rows[0].cells.length===1 && rows[0].cells[0].textContent.trim()==='Ingen vagter fundet') return [];
  const col=labels.indexOf('Vagt ID');
  requirePilotSource(col>=0 && labels.lastIndexOf('Vagt ID')===col && labels.includes('Vikar') && labels.includes('Kunde'));
  const ids=new Set();
  for (const row of rows) {
    if (row.cells.length===1 && row.cells[0].classList.contains('rapport_grupper_header')
        && (row.hidden || row.style.display==='none')) continue;
    const id=row.cells[col]?.textContent.trim();
    requirePilotSource(row.cells.length===labels.length && /^[1-9]\d*$/.test(id) &&
      row.id==='vagtrow_booket_'+id && !ids.has(id));
    ids.add(id);
  }
  requirePilotSource(ids.size>0);
  return [...ids];
}

// Shared by the weekly report and the worker's own cancellation history.
const LOST_SHIFT_CATEGORIES = new Map([['179,39,39','syg'],['199,37,37','syg'],['23,54,230','sprang fra'],
  ['240,12,210','barn syg'],['233,240,26','udeblev']]);

// The transport distinguishes a proven end from a page that is still loading.
// It supplies allowlisted navigation and detail readers from the native list.
async function readPilotRange({tab,from,through,firstPage,readComment,checkLease,excludedColors}) {
  requirePilotSource(['afholdtgodkendt','afholdtikkegodkendt','anulbesat'].includes(tab));
  const ids=new Set(),rows=[];
  let previous=null,next=firstPage;
  const completed=()=>({tab,from,through,complete:true,rows});
  while (next) {
    requirePilotSource(await checkLease());
    const page=await next();
    requirePilotSource(page?.panel?.id==='tabcontent_'+tab && page.panel.ownerDocument.querySelector('#password')===null);
    const items=page.panel.querySelectorAll('tr[id^="vagtrow_"]');
    requirePilotSource(items.length || (page.verifiedEmpty===true && page.end===true && !ids.size));
    for (const tr of items) {
      const cell=n=>tr.cells[n]?.textContent.trim();
      const id=cell(4), match=/(?:^|\s)(\d{2})\.(\d{2})\.(\d{4})$/.exec(cell(5)||'');
      requirePilotSource(typeof id==='string' && /^[1-9]\d*$/.test(id) && tr.id.endsWith('_'+id) && match);
      const date=match[3]+'-'+match[2]+'-'+match[1];
      requirePilotSource(new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date && (!previous||date<=previous));
      requirePilotSource(!ids.has(id));
      ids.add(id);
      previous=date;
      if(date<from || date>through) continue;
      if(tab!=='anulbesat'){rows.push({id,date});continue;}
      if (excludedColors && !tr.cells[3].children.length && !cell(3)) continue;
      const rgb=tr.cells[3].querySelector('span[style*="background-color"]')?.style.backgroundColor;
      const color=/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(rgb||'')?.slice(1).join(',');
      if(color && excludedColors?.has(color)) continue;
      const kategori=LOST_SHIFT_CATEGORIES.get(color);
      requirePilotSource(kategori && cell(6) && cell(10) && cell(12) && await checkLease());
      const detail=await readComment(id,tr);
      requirePilotSource(detail?.id===id && typeof detail.grund==='string' && detail.grund.trim() &&
        typeof detail.kommentar==='string');
      rows.push({id,date,tid:cell(6),vikar:cell(10),kunde:cell(12),kategori,grund:detail.grund,aarsag:detail.aarsag,
        kommentar:detail.kommentar.trim().toLowerCase()==='ingen annulleringskommentar'?'':detail.kommentar});
    }
    if(previous<from || (page.end===true && !page.next)) return completed();
    requirePilotSource(page.end===false && typeof page.next==='function' && items.length);
    next=page.next;
  }
  throw new Error('Unconfirmed page boundary');
}

// Scope the cache to one reserved week/revision. The transport must attest
// that it reached the end of each sorted date range (including all pages).
function createPilotWeekReader({monday,readRange,readBookingDocument}) {
  const {days}=weeklyReportPeriod(monday);
  let loading, ranges;
  async function loadRanges(checkLease) {
    const byDate=new Map(days.map(date=>[date,{date,heldApproved:[],heldPending:[],lost:[]}]));
    // A normal approval between scans can now only duplicate a shift. The union removes it.
    for (const [tab,key] of [['afholdtikkegodkendt','heldPending'],['afholdtgodkendt','heldApproved'],['anulbesat','lost']]) {
      // The overview is read once. readPilotRange checks every actual page and note.
      const result=await readRange(tab,days[0],days[6],checkLease);
      requirePilotSource(result?.complete===true && result.tab===tab && result.from===monday &&
        result.through===days[6] && Array.isArray(result.rows));
      for (const row of result.rows) {
        requirePilotSource(byDate.has(row?.date));
        byDate.get(row.date)[key].push(key==='lost'?row:row.id);
      }
    }
    return byDate;
  }
  return async function readDay(date,checkLease,checkStart=checkLease) {
    requirePilotSource(days.includes(date));
    // The worker has just checked the lease. Standalone readers check it here.
    requirePilotSource(await checkStart());
    if (!ranges) {
      loading ??= loadRanges(checkLease);
      ranges=await loading;
      // List reads intervened since the start of this day.
      requirePilotSource(await checkLease());
    }
    const day=ranges.get(date);
    const response=await readBookingDocument(date);
    requirePilotSource(response.date===date);
    return {...day,booked:parsePilotBookings(response.document),
      coverage:{heldApproved:true,heldPending:true,lost:true,booked:true}};
  };
}
  // The wall clock on the shift list is Danish, even when the laptop is abroad.
  function workerLocalTime() {
    const parts = new Intl.DateTimeFormat('sv-SE', {
      timeZone:'Europe/Copenhagen', dateStyle:'short', timeStyle:'medium'
    }).format(new Date(now()));
    return new Date(parts.replace(' ', 'T')).getTime();
  }

  function workerCancellationColor(cell) {
    if (!cell) throw new Error('Manglende kategorifelt');
    if (!cell.children.length && !normalizeText(cell.textContent)) return '';
    const markers = cell.querySelectorAll('span[style*="background-color"]');
    const color = markers.length === 1 && markers[0].style.backgroundColor;
    const rgb = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(color || '');
    if (!rgb) throw new Error('Ukendt kategorimarkering');
    return rgb.slice(1).join(',');
  }

  function sameWorkerShift(a, b) {
    return a.customer === b.customer && a.end === b.end && a.start === b.start;
  }

  function addWorkerHistoryRow(records, row) {
    const previous = records.get(row.id);
    if (previous && (!sameWorkerShift(previous, row) || previous.color !== row.color)) {
      throw new Error('Vagthistorik ændret under hentning');
    }
    records.set(row.id, row);
  }

  async function verifiedWorkerCancellations(workerId, {counts, cancellations}) {
    if (!cancellations || cancellations.size !== counts.annullerede) return null;
    const rows = new Map(cancellations);
    if (counts.annulleredeloenudbetalt) {
      const paid = await fetchWorkerCancellationSummary(workerId, undefined, 'annulleredeloenudbetalt');
      if (!paid || paid.size !== counts.annulleredeloenudbetalt) return null;
      for (const row of paid.values()) addWorkerHistoryRow(rows, row);
    }
    return rows;
  }

  function workerCompletionText(done, missed) {
    const total = done + missed;
    if (!total) return '–';
    const tenths = Math.round(done * 1000 / total);
    if (missed && tenths === 1000) return '>99,9 %';
    if (done && tenths === 0) return '<0,1 %';
    return (tenths / 10).toFixed(1).replace('.', ',') + ' %';
  }

  // Only short-lived, per-tab totals. Never persist individual shifts, reasons or percentages.
  const workerOverviewMemory = new Map();
  function cachedWorkerOverview(key) {
    const current = now();
    for (const [id, entry] of workerOverviewMemory) {
      if (entry.expires <= current) workerOverviewMemory.delete(id);
    }
    return workerOverviewMemory.get(key)?.data || getCachedWorkerHoverData(key);
  }

  // The profile also includes cancellations of the entire shift and retired codes.
  // The old dark red 199,37,37 denotes withdrawal in the historical settings.
  const WORKER_LOST_COLORS = new Set([...LOST_SHIFT_CATEGORIES.keys(),
    '8,105,24', // whole shift: Annulleret af vikaren
    '204,12,12', '226,9,242', // whole shift: sick or child sick
    '217,31,31', '217,28,28', '87,81,166' // legacy sick and no-show
  ]);

  async function calculateWorkerHistory(workerId, data) {
    const {historySource, ...base} = data;
    const cancellations = await verifiedWorkerCancellations(workerId, historySource).catch(() => null);
    if (!cancellations) return null;
    const completed = await readWorkerCompletedRows(workerId, historySource.counts);
    const cutoff = workerLocalTime();
    if (!Number.isFinite(cutoff)) throw new Error('Ukendt tidspunkt');
    let missed = 0;
    for (const row of cancellations.values()) {
      const relevant = WORKER_LOST_COLORS.has(row.color);
      // Retired plain red is shared by customer and worker reasons.
      if (row.color === '255,0,0' && row.end <= cutoff) return null;
      const held = completed.get(row.id);
      if (held) {
        // A paid customer cancellation is neutral. Conflicting outcomes invalidate both totals.
        if (relevant || !sameWorkerShift(held, row)) return null;
        completed.delete(row.id);
      }
      if (relevant && row.end <= cutoff) missed++;
    }
    const byCustomer = workerCustomerCounts(completed, cutoff);
    const totalCompletedShifts = Object.values(byCustomer).reduce((a,b) => a+b, 0);
    const completionText = workerCompletionText(totalCompletedShifts, missed);
    if (Object.values(base).every(value => value != null)) {
      const result = {...base, totalCompletedShifts, completionText, byCustomer};
      workerOverviewMemory.set(workerId, {data:result, expires:now()+WORKER_HOVER_CACHE_MS});
      if (workerOverviewMemory.size > WORKER_HOVER_CACHE_LIMIT) {
        workerOverviewMemory.delete(workerOverviewMemory.keys().next().value);
      }
    }
    return {completionText, totalCompletedShifts, byCustomer};
  }

  function getWorkerCompletionHistory(workerId, data) {
    const key = 'completion:' + workerId;
    if (workerHoverRequests.has(key)) return workerHoverRequests.get(key);
    if (workerHistoryActive >= 2) return Promise.resolve(null);
    workerHistoryActive++;
    const work = calculateWorkerHistory(workerId, data).finally(() => {
      workerHoverRequests.delete(key);
      workerHistoryActive--;
    });
    workerHoverRequests.set(key, work);
    return work;
  }

  // Only the two read operations behind the shift list and its cancellation notes.
  async function weeklyListDocument(parameters) {
    const url = ORIGIN + '/index.php';
    const options = {mode:'same-origin', redirect:'error', requireFull:true};
    const doc = parameters
      ? await fetchDocument(url, {...options, method:'POST', body:new URLSearchParams(parameters)})
      : await fetchDocument(url + '?page=vagtlist&tab=afholdtgodkendt', options);
    requirePilotSource(!doc.querySelector('#password, #login-form, input[type="password"]'));
    return doc;
  }

  async function weeklyCancellationNote(id, row) {
    const toggle = "ToggleVagtComments(" + id + ",'anul');return false;";
    const matches = root => Array.from(root.querySelectorAll('a[onclick]'))
      .filter(link=>link.getAttribute('onclick').replace(/\s+/g,'')===toggle.replace(/\s+/g,''));
    requirePilotSource(matches(row).length===1);
    const doc = await weeklyListDocument({page:'show_vagt_notes', ajax:'true', vagt_id:id, vagttype:'anul'});
    requirePilotSource(matches(doc).length===1);
    function field(label) {
      const headings = [...doc.querySelectorAll('h1')].filter(h=>h.textContent.trim()===label);
      const paragraph = headings[0]?.nextElementSibling;
      requirePilotSource(headings.length===1 && paragraph?.tagName==='P' && !paragraph.hidden &&
        paragraph.style.display!=='none' && !paragraph.querySelector('script,style,form'));
      for (const br of paragraph.querySelectorAll('br')) br.replaceWith('\n');
      return paragraph.textContent.replace(/[ \t]+/g,' ').replace(/\s*\n\s*/g,'\n').trim();
    }
    const aarsag = field('Årsag til annullering');
    return {id, grund:field('Grund til annullering'), kommentar:field('Kommentar til annullering'),
      aarsag:/^ingen annulleringsårsag$/i.test(aarsag) ? '' : aarsag};
  }

  function weeklyListPage(doc, tab, offset, total) {
    const tables = doc.querySelectorAll('table.vagtlist');
    requirePilotSource(tables.length===1);
    const [header,...rows] = tables[0].rows;
    const labels = Array.from(header?.cells || [], cell=>cell.textContent.trim());
    requirePilotSource(labels.length===14 && labels[4]==='Vagt ID' && labels[5]==='Dato' &&
      labels[6]==='Tidsrum' && labels[10]==='Vikar' && labels[12]==='Kunde');
    requirePilotSource(rows.length===Math.min(100,total-offset) && rows.every(row=>
      row.cells.length===14 && row.id==='vagtrow_booket_'+row.cells[4].textContent.trim()));
    const pages = Array.from(doc.querySelectorAll('a[onclick^="switchpage"]'));
    const active = pages.filter(a=>/^\d+$/.test(a.textContent.trim()) && a.style.fontWeight==='bold');
    const next = pages.filter(a=>a.textContent.trim()==='Næste side');
    const action = n=>"switchpage('"+tab+"',"+n+"); return false;";
    const end = offset+rows.length===total;
    requirePilotSource(active.length===1 && active[0].getAttribute('onclick')===action(offset) &&
      (end ? !next.length : next.length===1 && next[0].getAttribute('onclick')===action(offset+100)));
    const panel = doc.createElement('div');
    panel.id = 'tabcontent_'+tab;
    panel.append(tables[0]);
    return {panel,end};
  }

  function weeklyRangeSource() {
    // Non-reporting categories observed in the cancellation list. Unknown colours
    // require review before a week can be used. Uncoloured cells have no category.
    const excludedColors = new Set(['174,235,146','13,2,2','45,181,86','205,60,207','34,181,68']);
    let overview;
    return async function readRange(tab, from, through, checkLease) {
      overview ??= await weeklyListDocument();
      const matching = overview.querySelectorAll('#'+tab+'_link');
      requirePilotSource(matching.length===1);
      const total = parseLabelCount(matching[0].textContent);
      requirePilotSource(Number.isSafeInteger(total) && total>=0);
      if (total===0) return {tab,from,through,complete:true,rows:[]};
      async function load(offset) {
        requirePilotSource(offset<3000);
        const doc = await weeklyListDocument({page:'vagtlist_get',ajax:'true',switchpage:'true',
          type:tab,offset:String(offset),field:'dato',sort:'desc',query:''});
        const page = weeklyListPage(doc,tab,offset,total);
        if (!page.end) page.next = ()=>load(offset+100);
        return page;
      }
      return readPilotRange({tab,from,through,firstPage:()=>load(0),readComment:weeklyCancellationNote,
        checkLease,excludedColors});
    };
  }

// Pilot entry point with injected source and conditional list transport.
// No credentials, persistent browser storage or delivery actions.
function weeklyReportPeriod(monday) {
  const start = new Date(monday + 'T00:00:00Z');
  if (!Number.isFinite(+start) || start.toISOString().slice(0,10) !== monday || start.getUTCDay() !== 1)
    throw new Error('Invalid report Monday');
  // These are civil dates, represented in UTC strictly for calendar arithmetic.
  const days = Array.from({length:7}, (_,i) => new Date(+start+i*86400000).toISOString().slice(0,10));
  const year = Number(days[3].slice(0,4));
  const week = 1 + Math.floor((Date.parse(days[3]) - Date.UTC(year,0,1)) / (7*86400000));
  return {days,year,week};
}

function weeklyReportDocument(monday, readings) {
  const {days,year,week} = weeklyReportPeriod(monday);
  const heldDates=new Map(), lostIds=new Set();
  function requireData(condition) {
    if (!condition) throw new Error('Incomplete report source');
  }
  function ids(list) {
    requireData(Array.isArray(list) && Array.from(list).every(id=>typeof id==='string' && /^[1-9]\d*$/.test(id)));
    requireData(new Set(list).size===list.length);
    return list;
  }
  requireData(readings.length===7);
  const dage=days.map((dato,i)=>{
    const day=readings[i];
    requireData(day?.date===dato);
    requireData(['heldApproved','heldPending','booked','lost'].every(key=>day.coverage?.[key]===true));
    const held=new Set([...ids(day.heldApproved),...ids(day.heldPending)]);
    for (const id of held) {
      requireData(!heldDates.has(id));
      heldDates.set(id,dato);
    }
    const bookede=ids(day.booked).length;
    requireData(Array.isArray(day.lost));
    const mistede=Array.from(day.lost,row=>{
      const {id,date,vikar,kunde,tid,kategori,grund,kommentar}=row;
      ids([id]);
      requireData(!lostIds.has(id) && date===dato && ['syg','sprang fra','barn syg','udeblev'].includes(kategori));
      requireData([vikar,kunde,tid,grund].every(v=>typeof v==='string' && v.trim()) && typeof kommentar==='string');
      lostIds.add(id);
      const result={id,date,vikar,kunde,tid,kategori,grund,kommentar};
      if (typeof row.aarsag==='string' && row.aarsag) result.aarsag=row.aarsag;
      return result;
    }).sort((a,b)=>a.tid.localeCompare(b.tid)||a.id.localeCompare(b.id));
    return {dato,afholdte:held.size,bookede,mistede};
  });
  requireData([...lostIds].every(id=>!heldDates.has(id)));
  return {kilde:'Temponizer',bookede_kilde:'Temponizer – datolisten bag Aktivitet idag → Booket',
    komplet:true,iso_aar:year,iso_uge:week,mandag:monday,soendag:days[6],afholdte:heldDates.size,dage};
}

async function runWeeklyReportJob({read,compareAndSet,readDay}, eligible=()=>true, onReserved=()=>{}) {
  if (!eligible()) return 'interrupted';
  const job=await read();
  // Only an explicit PilotEnabled=false from the current period means a pause.
  if (!eligible()) return 'interrupted';
  if (job===null) return 'idle';
  const {days}=weeklyReportPeriod(job.monday);
  if (!Number.isFinite(job.serverTime) || !Number.isSafeInteger(job.revision) || job.revision<1)
    throw new Error('Invalid report job');
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Copenhagen'}).format(job.serverTime);
  if (days[6]>=today) return 'waiting';
  if (job.completedRevision===job.revision) {
    if (typeof job.publication!=='string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(job.publication) ||
        job.lease) throw new Error('Unconfirmed weekly publication');
    return 'current';
  }
  if (job.lease && job.lease.until>job.serverTime) return 'busy';
  const token=crypto.randomUUID();
  function concreteTag(tag) {
    if (typeof tag!=='string' || !/^(?:W\/)?"[^"\r\n]+"$/.test(tag)) throw new Error('Missing list revision');
    return tag;
  }
  const leaseMs=10*60*1000;
  const lease={token,until:job.serverTime+leaseMs};
  if (!eligible()) return 'interrupted';
  try {
    if (!await compareAndSet(concreteTag(job.etag),{lease})) return 'busy';
  } catch (error) {
    if (!await owned()) throw error;
  }
  if (!eligible()) return 'interrupted';
  onReserved();
  async function owned() {
    if (!eligible()) return null;
    const live=await read();
    return eligible() && live?.monday===job.monday && live.revision===job.revision && live.lease?.token===token &&
      Number.isFinite(live.serverTime) && live.serverTime<live.lease.until ? live : null;
  }
  async function checkLease() {
    const live=await owned();
    if (!live) return false;
    if (live.lease.until-live.serverTime>leaseMs/2) return true;
    if (!await compareAndSet(concreteTag(live.etag),{lease:{token,until:live.serverTime+leaseMs}})) return false;
    // The renewal response itself can arrive after a takeover or expiry.
    return !!await owned();
  }
  const readings=[];
  for (const day of days) {
    if (!await checkLease()) return eligible() ? 'superseded' : 'interrupted';
    readings.push(await readDay(day,checkLease,eligible));
  }
  const payload=weeklyReportDocument(job.monday,readings);
  const live=await owned();
  if (!live) return eligible() ? 'superseded' : 'interrupted';
  try {
    if (!await compareAndSet(concreteTag(live.etag),{lease:null,completedRevision:job.revision,publication:token,payload}))
      return 'superseded';
  } catch (error) {
    // Verify a lost acknowledgement exactly like a 204. Never resend the payload.
    if (error?.status===401 || error?.status===403 || error?.preflight) throw error;
  }
  if (!eligible()) return 'interrupted';
  const saved=await read();
  if (!eligible()) return 'interrupted';
  if (saved?.monday!==job.monday || saved.revision!==job.revision || saved.publication!==token ||
      saved.completedRevision!==job.revision || saved.lease) throw new Error('Unconfirmed weekly publication');
  return 'published';
}

// Start on page load. A previous run settles before its successor is scheduled.
function startWeeklyReportPilot({createDependencies, eligible, generation=()=>true, intervalMs=300000, onState=()=>{}}) {
  let stopped=false, timer;
  async function tick() {
    // A later leader must rediscover the week and revision, even in this same tab.
    const period=generation();
    const active=()=>!stopped && !!period && period===generation() && eligible();
    try {
      if (active()) {
        const dependencies=await createDependencies(active);
        const state=dependencies && await runWeeklyReportJob(dependencies,active,()=>onState('reserved'));
        if (!stopped && (state || !active())) onState(active() ? state : 'interrupted');
      }
    } catch { if (!stopped) onState(active() ? 'unavailable' : 'interrupted'); }
    if (!stopped) timer=setTimeout(tick,intervalMs);
  }
  void tick();
  return () => { stopped=true; clearTimeout(timer); };
}
// Bind to the reviewed list, including if its display name changes.
function weeklyListUrl(site) {
  return site + "/_api/web/lists(guid'1f400069-fceb-4368-880f-90a228421990')";
}

// Only complete verbose OData replies from the requested list or group are usable.
// In particular, a partial empty page cannot establish an empty visitors group.
async function readWeeklyListData(request,url) {
  const response=await request({url,headers:{Accept:'application/json;odata=verbose','Cache-Control':'no-cache'}});
  const headers=response.responseHeaders || '';
  if (response.status!==200 || response.redirected || /^content-range:/im.test(headers) ||
      (response.finalUrl && new URL(response.finalUrl).href!==new URL(url).href)) throw new Error('Incomplete weekly response');
  const envelope=JSON.parse(response.responseText);
  const data=envelope?.d;
  if (!data || typeof data!=='object' || Array.isArray(data) || Object.hasOwn(envelope,'value') || Object.hasOwn(data,'value') || Object.hasOwn(envelope,'results')) throw new Error('Invalid weekly response');
  for (const page of [envelope,data]) {
    if (['error','odata.error','@odata.error','__next','odata.nextLink','@odata.nextLink'].some(k=>Object.hasOwn(page,k)) ||
        ['__count','odata.count','@odata.count'].some(k=>Object.hasOwn(page,k) &&
          (!Array.isArray(data.results) || ![data.results.length,String(data.results.length)].includes(page[k])))) {
      throw new Error('Incomplete weekly list');
    }
  }
  const dates=[...headers.matchAll(/^date:[ \t]*([^\r\n]+)/gim)];
  return {data,serverTime:dates.length===1 ? Date.parse(dates[0][1]) : NaN};
}

function lastReportMonday(serverTime) {
  if (!Number.isFinite(serverTime)) throw new Error('Missing SharePoint time');
  const date = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Copenhagen'}).format(serverTime);
  const monday = new Date(date+'T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay()+6)%7 - 7);
  return monday.toISOString().slice(0,10);
}

async function findWeeklyReportJob({site, request, digest}) {
  const list = weeklyListUrl(site);
  const accept = 'application/json;odata=verbose';
  const {data:properties,serverTime} = await readWeeklyListData(request,list+'?$select=ListItemEntityTypeFullName,HasUniqueRoleAssignments');
  const monday = lastReportMonday(serverTime);
  if (properties?.HasUniqueRoleAssignments!==false) throw new Error('Review changed list permissions');
  const type = properties.ListItemEntityTypeFullName;
  if (typeof type!=='string' || !/^SP\.Data\.[A-Za-z0-9_]+$/.test(type)) throw new Error('Invalid list type');
  const {data:field} = await readWeeklyListData(request,list+"/fields/getbyinternalnameortitle('Title')?$select=EnforceUniqueValues,Indexed");
  if (field?.EnforceUniqueValues!==true || field.Indexed!==true) throw new Error('Missing unique week key');
  async function lookup() {
    const filter = encodeURIComponent("Title eq '"+monday+"'");
    const {data} = await readWeeklyListData(request,list+'/items?$select=Id,Title&$top=2&$filter='+filter);
    if (!Array.isArray(data.results) || data.results.length>1) throw new Error('Incomplete week lookup');
    if (!data.results.length) return null;
    const row = data.results[0];
    if (row?.Title!==monday || !Number.isSafeInteger(row.Id) || row.Id<1) throw new Error('Invalid week lookup');
    return {monday,itemId:row.Id};
  }
  const existing = await lookup();
  if (existing) return existing;
  const token = await digest();
  // SharePoint applies the configured PilotEnabled default only on creation.
  try {
    await request({method:'POST',url:list+'/items',headers:{Accept:accept,'Content-Type':accept,'X-RequestDigest':token},
      data:JSON.stringify({__metadata:{type},Title:monday,SourceRevision:1,CompletedRevision:0})});
  } catch (error) {
    if ([401,403].includes(error?.status)) throw error;
    // Another client can win creation, or the successful response can be lost.
  }
  const confirmed = await lookup();
  if (!confirmed) throw new Error('Week creation unconfirmed');
  return confirmed;
}

// One private pilot row per week. Use the existing gmRequest
// and getSharePointDigest in TP; the integration test supplies isolated HTTP.
function weeklyReportList({site, itemId, monday, request, digest, checkAccess}) {
  if (!Number.isSafeInteger(itemId) || itemId<1) throw new Error('Invalid pilot item');
  const url=weeklyListUrl(site)+"/items("+itemId+")";
  const accept='application/json;odata=verbose';
  let entityType;
  async function read() {
    const fields='Title,PilotEnabled,SourceRevision,CompletedRevision,LeaseToken,LeaseUntil,Publication,HasUniqueRoleAssignments';
    const {data:row,serverTime}=await readWeeklyListData(request,url+'?$select='+fields);
    if (row.Title!==monday || lastReportMonday(serverTime)!==monday || row.HasUniqueRoleAssignments!==false)
      throw new Error('Week key or access changed');
    if (row?.PilotEnabled===false) return null;
    if (row?.PilotEnabled!==true || !Number.isSafeInteger(row.SourceRevision) ||
      !Number.isSafeInteger(row.CompletedRevision) || row.CompletedRevision<0 ||
      row.CompletedRevision>row.SourceRevision) throw new Error('Invalid list configuration');
    entityType=row.__metadata?.type;
    if (typeof entityType!=='string' || !/^SP\.Data\.[A-Za-z0-9_]+$/.test(entityType)) throw new Error('Missing list metadata');
    const lease=row.LeaseToken ? {token:row.LeaseToken,until:Date.parse(row.LeaseUntil)} : null;
    if (lease ? !Number.isFinite(lease.until) : row.LeaseUntil!=null) throw new Error('Invalid list lease');
    return {monday:row.Title,revision:row.SourceRevision,completedRevision:row.CompletedRevision,
      publication:row.Publication,lease,serverTime,etag:row.__metadata.etag};
  }
  async function compareAndSet(etag,patch) {
    if (!entityType || !/^(?:W\/)?"[^"\r\n]+"$/.test(etag)) throw new Error('Missing list revision');
    const body={__metadata:{type:entityType},LeaseToken:patch.lease?.token||null,
      LeaseUntil:patch.lease ? new Date(patch.lease.until).toISOString() : null};
    if (patch.payload) {
      body.WeekJson=JSON.stringify(patch.payload);
      if (body.WeekJson.length>60000) throw new Error('Report exceeds pilot field limit');
      body.Publication=patch.publication;
      body.CompletedRevision=patch.completedRevision;
    }
    const token=await digest();
    if (patch.payload) {
      try { await checkAccess(); }
      catch { throw Object.assign(new Error('Unconfirmed weekly access'),{preflight:true}); }
      // Digest and access checks may outlive this reservation, even without an ETag change.
      const current=await read();
      if (!current || current.etag!==etag || current.revision!==patch.completedRevision ||
          !current.lease || current.lease.token!==patch.publication || current.serverTime>=current.lease.until) return false;
    }
    try {
      const response=await request({method:'POST',url,headers:{Accept:accept,'Content-Type':accept,
        'X-RequestDigest':token,'X-HTTP-Method':'MERGE','IF-MATCH':etag},data:JSON.stringify(body)});
      if (response.status!==204) throw new Error('Unconfirmed list update');
      return true;
    } catch (error) {
      if (error?.status===412) return false;
      throw error;
    }
  }
  return {read,compareAndSet};
}

// Called once per polling attempt. A later source revision gets fresh range data.
async function weeklyReportDependencies({site,request,digest,checkAccess,readRange,readBookingDocument=readPilotBookingDocument}) {
  const job = await findWeeklyReportJob({site,request,digest});
  const list = weeklyReportList({site,request,digest,checkAccess,...job});
  const readDay = createPilotWeekReader({monday:job.monday,readRange,readBookingDocument});
  return {...list,readDay};
}
  const weeklyStatusLabels = Object.freeze({
    waiting:'Afventer kontrol', busy:'En anden browser henter vagter', idle:'Uge sat på pause',
    interrupted:'Kontrol afbrudt · afventer nyt forsøg', reserved:'Ugen er reserveret · henter vagter',
    superseded:'Afventer næste kontrol', unavailable:'Kontrol afventer nyt forsøg',
    published:'Ugens vagter er gemt', current:'Ugens vagter er gemt'
  });
  let weeklyStatus = 'waiting';

  function showWeeklyStatus(state) {
    weeklyStatus = state;
    const label = document.getElementById('tpWeeklyStatus');
    if (label) {
      label.textContent = weeklyStatusLabels[state];
      if (state==='waiting' || state==='reserved') delete label.dataset.state;
      else label.dataset.state = state;
    }
  }

  async function checkWeeklyAccess(site, request) {
    const web = site+'/_api/web';
    const list = weeklyListUrl(site);
    const read = async url => (await readWeeklyListData(request,url)).data;
    const visitors = await read(web+"/sitegroups/getbyname('Bes%C3%B8gende%20p%C3%A5%20Vikarkonsulenter')/users?$select=Id&$top=1");
    requirePilotSource(Array.isArray(visitors.results) && visitors.results.length===0);
    const field = await read(list+"/fields/getbyinternalnameortitle('WeekJson')?$select=TypeAsString,RichText,AppendOnly");
    requirePilotSource(field?.TypeAsString==='Note' && field.RichText===false && field.AppendOnly===false);
    const permissions = await read(list+'?$select=HasUniqueRoleAssignments');
    requirePilotSource(permissions?.HasUniqueRoleAssignments===false);
  }

  function initWeeklyReport({startup=false}={}) {
    if (ORIGIN!=='https://ajourcare.temponizer.dk' || window.top!==window) return;
    const site = TP_MAIL_PUSH.spSite;
    const throttle = 'tpWeeklyPilotNextCheckV1';
    const eligible = () => navigator.onLine && !document.querySelector('#login-form,#password') &&
      !!document.querySelector('a[href="index.php?page=logout"]');
    function throttled() {
      const until = Number(localStorage.getItem(throttle));
      const time = now();
      return until>time && until<=time+3600000;
    }
    // Stagger only a due automatic start. Reserve nothing until the pilot has
    // checked the current leader, session and shared deadline after the wait.
    if (startup && getLeadershipGeneration() && eligible()) {
      let due = true;
      try { due = !throttled(); } catch { /* The pilot handles storage errors and retries. */ }
      if (due) {
        setTimeout(() => runtimeGuard.run('weeklyReport',initWeeklyReport),1500);
        return;
      }
    }
    async function createDependencies(active) {
      if (throttled()) return null;
      // Only a deadline is shared locally. A fresh leadership check precedes each source read.
      localStorage.setItem(throttle,String(now()+300000));
      const guardedRequest = options => {
        if (!active()) throw new Error('Report client unavailable');
        return gmRequest({...options,spStep:'weekly',spAuto:!options.method || options.method==='GET'});
      };
      const checkAccess = () => checkWeeklyAccess(site,guardedRequest);
      await checkAccess();
      if (!active()) return null;
      const digest = () => {
        if (!active()) throw new Error('Report client unavailable');
        return getSharePointDigest();
      };
      return weeklyReportDependencies({site,request:guardedRequest,digest,checkAccess,readRange:weeklyRangeSource()});
    }
    function onState(state) {
      showWeeklyStatus(state);
      if (state==='published' || state==='current' || state==='idle') {
        localStorage.setItem(throttle,String(now()+3600000));
      }
    }
    startWeeklyReportPilot({createDependencies,eligible,generation:getLeadershipGeneration,onState,intervalMs:60000});
  }

  function callStyles() {
    // Keep every selector on the script's overlay or its own receipt. The host
    // controls the phone link, the worker photo, and the destination profile.
    return `
      .tp-quick-no-answer-cell > .tp-quick-no-answer-menu {
        box-sizing:border-box; min-width:100px;
        border:1px solid #bed3de !important; border-radius:6px !important;
        box-shadow:0 6px 16px #11375229 !important;
        font-family:"Segoe UI",sans-serif;
      }
      .tp-quick-no-answer-cell > .tp-quick-no-answer-menu > .tp-quick-no-answer-button {
        box-sizing:border-box; height:28px; min-height:0;
        font:600 13px/28px "Segoe UI",sans-serif; border-radius:3px;
        text-align:left; text-transform:none;
      }
      .tp-quick-no-answer-cell > .tp-quick-no-answer-menu > .tp-quick-no-answer-button:enabled {
        color:#153752 !important;
      }
      .tp-quick-no-answer-cell > .tp-quick-no-answer-menu > .tp-quick-no-answer-button:enabled:is(:hover,:focus-visible) {
        background:#edf3f6 !important; outline:2px solid #287ca5; outline-offset:-2px;
      }
      img.tp-quick-call-confirmed {
        box-sizing:border-box; width:44px; height:24px; padding:3px 6px; vertical-align:middle;
        color:#007b73; background:#e6f8f2; border:1px solid #87c9b9; border-radius:6px;
        content:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='30' height='16' viewBox='0 0 30 16' fill='none' stroke='%23007b73' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath transform='translate(0 1) scale(.5833)' d='M7 3H4Q1 3 3 9c2 6 6 10 12 12q6 2 6-1v-4l-5-2-2 2q-4-2-6-6l2-2z'/%3E%3Cpath transform='translate(14 0) scale(.6667)' d='M4 12l5 5L20 6'/%3E%3C/svg%3E");
      }

      #tpWorkerHoverPopover, #tpWorkerHoverPopover *,
      #tpIncomingCallCard, #tpIncomingCallCard * {box-sizing:border-box}
      #tpWorkerHoverPopover {
        width:338px; font:14px/1.35 "Segoe UI",sans-serif; text-align:left;
        border:1px solid #c0d3de !important; border-radius:9px !important;
        color:#163249 !important; box-shadow:0 6px 21px #11375222 !important;
      }
      #tpWorkerHoverPopover .tp-worker-hover-head {
        background:#113752 !important; color:white; padding:13px 15px; font-size:15px;
      }
      #tpWorkerHoverPopover .tp-worker-hover-head .tp-worker-hover-period {color:#d8e8f2;font:400 13px/1.35 "Segoe UI",sans-serif}
      #tpWorkerHoverPopover .tp-worker-hover-row {
        padding:10px 14px; color:#163249 !important; border-color:#dbe4ea;
        font:14px/1.35 "Segoe UI",sans-serif;
      }
      #tpWorkerHoverPopover .tp-worker-hover-row[data-worker-completion],
      #tpWorkerHoverPopover [data-worker-completion] :is(.tp-worker-hover-label,.tp-worker-hover-value,strong) {
        font-weight:700; font-variant-numeric:tabular-nums;
      }
      @media (max-width:330px) {
        #tpWorkerHoverPopover [data-worker-completion] :is(.tp-worker-hover-label,strong) {font-size:12px}
        #tpWorkerHoverPopover .tp-worker-hover-row[data-worker-completion] {gap:4px}
      }
      #tpWorkerHoverPopover .tp-worker-hover-row[href]:is(:hover,:focus-visible) {background:#e8f3fa}
      #tpWorkerHoverPopover .tp-worker-hover-pair .tp-worker-hover-row:first-child {border-right-color:#dbe4ea}
      #tpWorkerHoverPopover .tp-worker-hover-label {font-size:14px}
      #tpWorkerHoverPopover .tp-worker-hover-count strong,
      #tpWorkerHoverPopover .tp-worker-hover-value strong {color:#12547a;font-size:15px}
      #tpWorkerHoverPopover .tp-worker-hover-value .tp-worker-hover-detail,
      #tpWorkerHoverPopover .tp-worker-hover-count small {font-size:11.5px;color:#536d7d}
      #tpWorkerHoverPopover .tp-worker-hover-row .tp-worker-hover-arrow {font-size:18px;color:#12547a}
      #tpWorkerHoverPopover :is(.tp-worker-hover-loading,.tp-worker-hover-error) {color:#536d7d;padding:12px 14px}
      #tpWorkerHoverPopover .tp-worker-hover-retry {color:#12547a}
      @media (max-width:330px) {
        #tpWorkerHoverPopover .tp-worker-hover-head {padding:10px}
        #tpWorkerHoverPopover .tp-worker-hover-row {padding:9px 10px}
        #tpWorkerHoverPopover .tp-worker-hover-pair {grid-template-columns:1fr}
        #tpWorkerHoverPopover .tp-worker-hover-pair .tp-worker-hover-row:first-child {border-right:0}
      }

      /* The guide uses the larger heading for single results and the compact
         list when a shared number has more than one profile to choose from. */
      #tpIncomingCallCard {
        --tp-call-width:335px; --tp-call-header:14px 19px; --tp-call-size:17px;
        --tp-call-body:21px; --tp-call-gap:16px; --tp-call-name:16px;
        --tp-call-row:11px; --tp-call-border:#dfeaf1; --tp-call-background:#f4f9fc;
        width:min(var(--tp-call-width),calc(100vw - 16px)) !important; right:8px !important;
        display:flex; flex-direction:column; max-height:calc(100vh - 64px);
        text-align:left; color:#163249 !important; font:14px/1.4 "Segoe UI",sans-serif !important;
        border:0 !important; border-radius:11px !important; background:white !important;
        box-shadow:0 12px 40px #102f4640,0 1px 5px #1128384f !important;
      }
      #tpIncomingCallCard:has(a + a) {
        --tp-call-width:326px; --tp-call-header:12px 15px; --tp-call-size:15px;
        --tp-call-body:13px 15px 15px; --tp-call-gap:12px; --tp-call-name:14px;
        --tp-call-row:10px 12px; --tp-call-border:#d7e4ec; --tp-call-background:#f5f9fb;
        border:1px solid #bed3de !important; border-radius:10px !important;
        box-shadow:0 7px 23px #11375229 !important;
      }
      #tpIncomingCallCard > div:first-child {
        flex:none; background:#113752 !important; color:white !important; padding:var(--tp-call-header) !important;
      }
      #tpIncomingCallCard > div:first-child > :is(strong,span,button) {
        color:white !important; font:600 var(--tp-call-size)/1.35 "Segoe UI",sans-serif !important;
      }
      #tpIncomingCallCard:not(:has(a + a)) > div:first-child {
        gap:10px !important; border:0 !important;
      }
      #tpIncomingCallCard:not(:has(a + a)) strong {font-weight:700 !important; line-height:1.42 !important}
      #tpIncomingCallCard:not(:has(a + a)) > div:last-child {line-height:1.42}
      #tpIncomingCallCard:not(:has(a + a)) > div:last-child > span {line-height:22px}
      #tpIncomingCallCard:not(:has(a + a)) a {border-radius:6px !important}
      #tpIncomingCallCard:not(:has(a + a)) > div:first-child > span[aria-hidden] {
        font-size:0 !important; width:21px; height:21px;
        background:center/contain no-repeat url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M7 3H4Q1 3 3 9c2 6 6 10 12 12q6 2 6-1v-4l-5-2-2 2q-4-2-6-6l2-2z'/%3E%3C/svg%3E");
      }
      #tpIncomingCallCard:not(:has(a + a)) > div:first-child > button {font:400 24px/20px "Segoe UI",sans-serif !important}
      #tpIncomingCallCard > div:first-child > button:is(:hover,:focus-visible) {
        background:#ffffff26 !important; border-radius:4px; outline-color:white;
      }
      #tpIncomingCallCard > div:last-child {overflow:auto; padding:var(--tp-call-body) !important;color:#486478 !important}
      #tpIncomingCallCard > div:last-child > strong {font-size:16px !important; color:#163249; margin-bottom:4px}
      #tpIncomingCallCard > div:last-child > span {color:#496180 !important}
      #tpIncomingCallCard > div:last-child > div {
        color:#486478 !important; font-size:14px !important; margin-bottom:var(--tp-call-gap) !important;
      }
      #tpIncomingCallCard a {
        background:var(--tp-call-background) !important; padding:var(--tp-call-row) !important;
        border-radius:7px !important; border-color:var(--tp-call-border) !important; color:#163249 !important;
      }
      #tpIncomingCallCard a strong {font-size:var(--tp-call-name) !important}
      #tpIncomingCallCard a span {font-size:14px !important; color:#12547a !important; font-weight:600}
      #tpIncomingCallCard a:is(:hover,:focus-visible) {background:#e8f3fa !important}
      #tpWorkerHoverPopover :focus-visible, #tpIncomingCallCard a:focus-visible {
        outline:2px solid #287ca5; outline-offset:-2px;
      }
    `;
  }
  function profileStyles() {
    // The existing dialog owns focus, permissions, progress and every action.
    // In particular a successful lookup says nothing about saving the note.
    return `
      #tpAnnualDialog, #tpAuthorizationLookupPopup, #popup_master_util_loading_content:has(.tp-cpr-lookup-action) {
        --tp-profile-logo:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40' fill='none' stroke-linecap='round' stroke-width='5'%3E%3Cpath d='M28 20C40 8 22-1 13 9L5 17C-3 27 9 37 18 29L28 19' stroke='%2362dbc4'/%3E%3Cpath d='M12 20C0 32 18 41 27 31L35 23C43 13 31 3 22 11L12 21' stroke='white'/%3E%3Cpath d='m18 29 9-9' stroke='%2362dbc4'/%3E%3C/svg%3E");
        --tp-pad:clamp(14px,3vw,28px);
        --tp-border:#d8e3ea;
        --tp-muted:#516b7e;
        --tp-surface:#f3f7fa;
        --tp-navy:#113752;
        --tp-action:#12547a;
        color:#163249;
        font:16px/1.43 "Segoe UI",Arial,sans-serif;
        font-variant-numeric:tabular-nums;
        text-align:left;
        overflow-wrap:anywhere;
      }
      :is(#tpAnnualDialog,#tpAuthorizationLookupPopup)[id] {
        background:white;border:0;border-radius:11px;overflow:auto;overscroll-behavior:contain;
        color:#163249;font:16px/1.43 "Segoe UI",Arial,sans-serif;
        box-shadow:0 18px 54px #102f4655,0 1px 5px #102f4638;
      }
      :is(#tpAnnualDialog,#tpAuthorizationLookupPopup) * {box-sizing:border-box}
      #tpAnnualDialog header::before, #tpAuthorizationLookupPopup::before,
      #popup_master_util_loading_content:has(.tp-cpr-lookup-action)::before {
        content:"TP Notifikationer";display:flex;align-items:center;min-height:60px;
        background:var(--tp-navy) var(--tp-profile-logo) var(--tp-pad) center / 30px 30px no-repeat;
        color:white;font:600 18px/1.3 "Segoe UI",Arial,sans-serif;letter-spacing:-.25px;
        padding:0 12px 0 calc(var(--tp-pad) + 41px);box-sizing:border-box;white-space:pre-wrap;
      }
      #tpAuthorizationLookupPopup::before {content:"TP Notifikationer    │    Autorisation";padding-right:56px}
      #popup_master_util_loading_content:has(.tp-cpr-lookup-action)::before {
        content:"TP Notifikationer    │    CPR-opslag";border-radius:11px 11px 0 0;
      }
      #tpAnnualDialog header #tpAnnualClose, #tpAuthorizationLookupPopup #tpAuthorizationLookupPopupClose {
        position:absolute;right:14px;top:11px;width:38px;height:38px;margin:0;
        padding:0;border:0;color:white;background:transparent;font:26px/1 "Segoe UI",Arial,sans-serif;cursor:pointer;
      }
      #tpAnnualDialog header #tpAnnualClose:hover, #tpAuthorizationLookupPopup #tpAuthorizationLookupPopupClose:hover {
        background:#ffffff22;
      }
      #tpAnnualDialog header #tpAnnualClose:focus-visible, #tpAuthorizationLookupPopup #tpAuthorizationLookupPopupClose:focus-visible {
        outline:2px solid white;outline-offset:-3px;
      }
      #tpAnnualDialog[id] button, #tpAuthorizationLookupPopup :is(#tpAuthorizationCandidates,#tpAuthorizationSearch) button,
      #popup_master_util_loading_content .tp-cpr-lookup-action > button[onclick] {
        background:white;color:#12547a;border:1px solid #c1d2de;border-radius:7px;min-height:39px;
        max-width:100%;height:auto;white-space:normal;padding:9px 14px;box-shadow:none;text-shadow:none;
        cursor:pointer;font:600 15px/1.3 "Segoe UI",Arial,sans-serif;
      }
      #tpAnnualDialog[id] button:enabled:hover, #tpAuthorizationLookupPopup #tpAuthorizationCandidates button:hover,
      #popup_master_util_loading_content .tp-cpr-lookup-action > button[onclick]:enabled:hover {background:#eaf4fb}
      #tpAnnualDialog[id] button:disabled {
        color:#607989;background:#ebf0f3;border-color:#dfe7ec;opacity:1;cursor:default;
      }
      #tpAuthorizationLookup[id] {width:fit-content;margin-top:5px}
      #tpAuthorizationLookup #tpAuthorizationLookupButton, #tpAnnualButton[id],
      #tpAnnualDialog #tpAnnualMatch button.tpMatchSave:enabled, #tpAuthorizationLookupPopup #tpAuthorizationSearch button {
        margin:0;padding:9px 13px;background:#12547a;color:#fff;border:1px solid #12547a;border-radius:6px;
        width:auto;max-width:100%;height:auto;min-height:36px;font:600 14px/1.3 "Segoe UI",Arial,sans-serif;
        white-space:normal;box-sizing:border-box;box-shadow:none;text-shadow:none;cursor:pointer;
      }
      #tpAnnualButton[id]::before, #tpAuthorizationLookupButton[id]::before {
        content:"";display:inline-block;width:16px;height:16px;vertical-align:-3px;margin-right:8px;
        background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='1.8' stroke-linejoin='round'%3E%3Cpath d='M12 2c3 2 5 3 9 3 0 9-2 13-9 17C5 18 3 14 3 5q5 0 9-3M8 12l3 3 5-6'/%3E%3C/svg%3E") center/contain no-repeat;
      }
      /* Only the inline control shares a table row with native profile fields. */
      #tpAuthorizationLookup #tpAuthorizationLookupButton {
        min-height:28px;padding:4px 9px;border-radius:4px;font-size:13px;line-height:18px;
      }
      #tpAuthorizationLookup #tpAuthorizationLookupButton::before {
        width:14px;height:14px;margin-right:6px;vertical-align:-2px;
      }
      #tpAnnualButton[id]:enabled:hover, #tpAuthorizationLookup #tpAuthorizationLookupButton:enabled:hover,
      #tpAnnualDialog #tpAnnualMatch button.tpMatchSave:enabled:hover, #tpAuthorizationLookupPopup #tpAuthorizationSearch button:hover {
        background:#0b4060;
      }
      #tpAnnualButton[id]:disabled, #tpAuthorizationLookup #tpAuthorizationLookupButton:disabled {opacity:.65;cursor:wait}
      #tpAnnualListOptions[id], #tpAnnualPreparationStatus[id] {
        margin:10px 0;font:13px/1.4 "Segoe UI",Arial,sans-serif;color:#163249;
      }
      #tpAnnualListOptions[id] input, #tpAnnualDialog input {width:16px;height:16px;accent-color:#12547a}
      #tpAnnualButton:focus-visible, #tpAuthorizationLookupPopup :focus-visible,
      #popup_master_util_loading_content .tp-cpr-lookup-action > button:focus-visible {
        outline:2px solid #1673af;outline-offset:2px;
      }

      /* Only style native CPR results that the existing recogniser has identified. */
      #popup_master_util_loading_content:has(.tp-cpr-lookup-action) {
        box-sizing:border-box;max-width:min(100%,752px);margin-inline:auto;padding-bottom:16px;
        background:white;border-radius:11px;
      }
      #popup_master_util_loading_content :has(> .tp-cpr-lookup-action) > h2 {
        margin:18px var(--tp-pad);font:650 24px/1.25 "Segoe UI",Arial,sans-serif;
        background:none;color:#163249;
      }
      #popup_master_util_loading_content .tp-cpr-lookup-action[class] {
        text-align:right;margin:8px var(--tp-pad);max-width:100%;
      }

      /* Single lookup stays nonmodal. A shaded surround never intercepts input. */
      #tpAuthorizationLookupPopup[id] {
        width:680px;top:50% !important;left:clamp(50%,100vw - 380px,calc(50% + 150px)) !important;
        transform:translate(-50%,-50%);box-shadow:0 18px 54px #102f4655,0 1px 5px #102f4638,0 0 0 200vmax #112c412e;
      }
      #tpAuthorizationLookupPopup:has(#tpAuthorizationCandidates:not([hidden])) {width:708px}
      #tpAuthorizationLookupPopup #tpAuthorizationLookupPopupHeader {
        grid-template-columns:48px minmax(0,1fr);gap:16px;
        padding:24px var(--tp-pad) 20px;background:white !important;border:none;
      }
      #tpAuthorizationLookupPopup #tpAuthorizationLookupPopupTitle,
      #tpAnnualDialog #tpAnnualMatch h3 {font:680 26px/1.26 "Segoe UI",Arial,sans-serif;letter-spacing:-.55px;color:#163249}
      #tpAuthorizationLookupPopup #tpAuthorizationLookupPopupSubtitle {
        font-size:15px;color:var(--tp-muted);margin-top:4px;
      }
      #tpAuthorizationLookupPopup #tpAuthorizationLookupPopupIcon {
        width:48px;height:48px;border-radius:11px;font-size:25px;background:#fff4dc;color:#814507;
      }
      #tpAuthorizationLookupPopup[data-state=success] #tpAuthorizationLookupPopupIcon {background:#e2f5ee;color:#086854}
      #tpAuthorizationLookupPopup[data-state=missing] #tpAuthorizationLookupPopupIcon {background:#fdebed;color:#a73342}
      #tpAuthorizationLookupPopup[data-state=loading] #tpAuthorizationLookupPopupIcon {background:#e6f3fb;color:#12547a}
      #tpAuthorizationLookupPopup #tpAuthorizationLookupDetails:not([hidden]) {
        display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 26px;margin:0 var(--tp-pad) 20px;
        background:var(--tp-surface);border-radius:8px;padding:18px 20px;
      }
      #tpAuthorizationLookupPopup #tpAuthorizationLookupDetails > div {display:block;border:0;padding:0}
      #tpAuthorizationLookupPopup #tpAuthorizationLookupDetails dt, #tpAuthorizationLookupPopup #tpAuthorizationSearch label {
        font-size:14px;color:var(--tp-muted);font-weight:600;margin-bottom:4px;
      }
      #tpAuthorizationLookupPopup [data-check-note] {
        font-size:15px !important;background:#eaf4fb;color:#214d6b;border-radius:7px;
        padding:15px 17px !important;margin:0 var(--tp-pad) 20px !important;
      }
      #tpAuthorizationLookupPopup [data-check-note][data-outcome=saved] {background:#e2f5ee;color:#086854}
      #tpAuthorizationLookupPopup [data-check-note][data-outcome=warning] {background:#fff4dc;color:#814507}
      #tpAuthorizationLookupPopup #tpAuthorizationCandidates, #tpAnnualDialog .tpMatchCandidates:not(:empty) {
        border:1px solid var(--tp-border);border-radius:9px;margin:0 var(--tp-pad) 20px;padding:0;
      }
      #tpAuthorizationLookupPopup #tpAuthorizationCandidates > div {
        display:grid;align-items:center;grid-template-columns:minmax(0,1fr) auto;column-gap:12px;
        padding:15px 18px;border:0;
      }
      #tpAuthorizationLookupPopup #tpAuthorizationCandidates > div + div {border-top:1px solid var(--tp-border)}
      #tpAuthorizationLookupPopup #tpAuthorizationCandidates span {font-size:15px;color:var(--tp-muted);margin:0}
      #tpAuthorizationLookupPopup #tpAuthorizationCandidates button {grid-area:1/2/3/3}
      #tpAuthorizationLookupPopup #tpAuthorizationSearch {padding:0 var(--tp-pad) 23px;border:0;margin:0}
      #tpAuthorizationLookupPopup #tpAuthorizationSearch button {white-space:nowrap;flex:none;padding-inline:19px}
      #tpAuthorizationLookupPopup #tpAuthorizationSearch button::before {
        content:"";display:inline-block;width:17px;height:17px;vertical-align:-4px;margin-right:8px;
        background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='1.8' stroke-linecap='round'%3E%3Cpath d='M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6'/%3E%3C/svg%3E") center/contain no-repeat;
      }
      #tpAuthorizationLookupPopup #tpAuthorizationSearch input {
        padding:9px 12px;border:1px solid #afc4d2;border-radius:6px;height:auto;color:#163249;
      }
      #tpAuthorizationLookupPopup #tpAuthorizationLookupPopupFooter {
        background:var(--tp-surface);border-color:var(--tp-border);padding:17px var(--tp-pad);
      }
      #tpAuthorizationLookupPopup #tpAuthorizationLookupPopupFooter span {color:var(--tp-muted);font-size:15px}
      #tpAuthorizationLookupPopup #tpAuthorizationLookupRegisterLink {
        order:-1;font:600 15px/1.4 "Segoe UI",Arial,sans-serif;color:var(--tp-action);
      }

      /* The annual table, match review and report display only the current run. */
      #tpAnnualDialog[id] {width:min(1200px,100vw - 32px);max-width:calc(100vw - 12px);padding:0}
      #tpAnnualDialog[id]::backdrop {background:#112c412e}
      #tpAnnualDialog[id] header {
        position:sticky;top:0;z-index:3;justify-content:flex-start;background:#113752;border:0;
        padding:0 60px 0 0;gap:4px;
      }
      #tpAnnualDialog[id] header h2 {
        padding:0 0 0 18px;border-left:1px solid #54758a;color:#fff;
        font:600 18px/1.3 "Segoe UI",Arial,sans-serif;
      }
      #tpAnnualDialog[id] .tpAnnualControls {
        padding:14px var(--tp-pad);font-size:15px;color:var(--tp-muted);
        border-bottom:1px solid var(--tp-border);background:var(--tp-surface);
      }
      #tpAnnualDialog #tpAnnualScope {padding:16px var(--tp-pad) 3px;color:var(--tp-muted);font-size:15px}
      #tpAnnualDialog #tpAnnualStatus {
        padding:0 var(--tp-pad) 14px;font-weight:650;font-size:21px;letter-spacing:-.3px;
      }
      #tpAnnualDialog #tpAnnualProgress {
        width:calc(100% - var(--tp-pad) * 2);margin:0 var(--tp-pad) 20px;height:10px;
        border-radius:12px;appearance:none;overflow:hidden;background:#e4edf2;accent-color:#119588;
      }
      #tpAnnualDialog progress::-webkit-progress-bar {background:#e4edf2}
      #tpAnnualDialog progress::-webkit-progress-value {background:#119588;border-radius:12px}
      #tpAnnualDialog[id] .tpAnnualTable {
        border:1px solid var(--tp-border);border-radius:9px;margin:0 var(--tp-pad) 18px;max-height:42vh;
      }
      #tpAnnualDialog[id] table {font:15px/1.42 "Segoe UI",Arial,sans-serif;color:#163249}
      #tpAnnualDialog[id] :is(th,td) {box-sizing:border-box;border-color:var(--tp-border);padding:12px 15px}
      #tpAnnualDialog[id] th {
        background:var(--tp-surface);letter-spacing:.7px;font-size:12px;text-transform:uppercase;color:#465f72;
      }
      #tpAnnualDialog[id] tbody tr:last-child td {border-bottom:0}
      #tpAnnualDialog[id] a {color:var(--tp-action);font-weight:600;text-decoration:none}
      #tpAnnualDialog[id] a:hover {text-decoration:underline}
      #tpAnnualDialog[id] td:first-child a {color:#163249;font-size:16px;font-weight:650}
      #tpAnnualDialog[id] .tpAnnualReview {color:#814507}
      #tpAnnualDialog[id] .tpAnnualValid {color:#086854;font-weight:600}
      #tpAnnualDialog[id] small {margin-top:3px;color:var(--tp-muted);font:14px/1.35 "Segoe UI",Arial,sans-serif}
      #tpAnnualDialog[id] td button {display:block;margin-top:8px;font-size:14px;padding:6px 12px;min-height:34px}
      #tpAnnualDialog details {border-left:4px solid #c68a2d;background:#fff8e9;margin-top:9px;padding:10px;color:#163249}
      #tpAnnualDialog summary {cursor:pointer;font-weight:600}
      #tpAnnualDialog details p {margin:8px 0 0}
      #tpAnnualDialog #tpAnnualMatch {
        margin:0 var(--tp-pad) 20px;border:0;border-bottom:1px solid var(--tp-border);
        background:white;padding:8px 3px 20px;max-height:53vh;
      }
      #tpAnnualDialog #tpAnnualMatch .tpMatchPerson {margin:4px 0 15px;color:var(--tp-muted)}
      #tpAnnualDialog #tpAnnualMatch .tpMatchStatus, #tpAnnualDialog #tpAnnualReport p:last-child {
        background:#fff4dc;color:#814507;padding:14px 17px;border-radius:7px;margin:12px 0;
      }
      #tpAnnualDialog #tpAnnualMatch .tpMatchCandidates:not(:empty) {
        margin:12px 0;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;
      }
      #tpAnnualDialog #tpAnnualMatch .tpMatchCandidates > * {margin:0;padding:14px;gap:12px}
      #tpAnnualDialog #tpAnnualMatch .tpMatchCandidates > label {align-items:center}
      #tpAnnualDialog #tpAnnualMatch .tpMatchWarning {color:var(--tp-muted);font-size:15px;margin-bottom:14px}
      #tpAnnualDialog #tpAnnualMatch .tpMatchSave {float:right}
      #tpAnnualDialog #tpAnnualMatch .tpMatchCancel {margin:0 6px 6px 0}
      #tpAnnualDialog #tpAnnualReport:not([hidden]) {
        padding:0 var(--tp-pad) 18px;background:white;border:0;display:grid;gap:8px 16px;
        grid-template-columns:repeat(2,minmax(0,1fr));font-size:15px;
      }
      #tpAnnualDialog #tpAnnualReport > * {grid-column:1/-1;margin:0}
      #tpAnnualDialog #tpAnnualReport > strong {font-size:24px;letter-spacing:-.5px}
      #tpAnnualDialog #tpAnnualReport p:is(:nth-of-type(3),:nth-of-type(6)) {
        grid-area:4/1/5/2;border:1px solid var(--tp-border);padding:14px 16px;border-radius:8px;
      }
      #tpAnnualDialog #tpAnnualReport p:nth-of-type(6) {grid-column:2/3}
      #tpAnnualDialog #tpAnnualReport p:nth-of-type(3)::before {content:"Autorisation"}
      #tpAnnualDialog #tpAnnualReport p:nth-of-type(6)::before {content:"Offentligt tilsyn"}
      #tpAnnualDialog #tpAnnualReport p:is(:nth-of-type(3),:nth-of-type(6))::before {
        display:block;font-weight:650;font-size:17px;background:var(--tp-surface);border-bottom:1px solid var(--tp-border);
        margin:-14px -16px 12px;border-radius:8px 8px 0 0;padding:10px 16px;
      }
      #tpAnnualDialog[id] footer {
        padding:16px var(--tp-pad);background:var(--tp-surface);color:#465f72;font-size:14px;border-color:var(--tp-border);
      }
      /* Give the partial report a side column where both it and the list fit.
         A closed dialog or cleared report must never be shown by presentation CSS. */
      @media(min-width:1100px) {
        #tpAnnualDialog[open]:has(#tpAnnualReport:is([data-phase=stopped],[data-phase=failed]):not([hidden])) {
          display:grid;grid-template-columns:minmax(0,1.9fr) minmax(0,1fr);
          column-gap:18px;background:var(--tp-surface);
          & > * {grid-column:1/-1}
          & .tpAnnualTable {
            grid-column:1;align-self:start;margin-right:0;background:white;max-height:54vh;
          }
          & #tpAnnualReport:not([hidden]) {
            display:block;grid-column:2;align-self:start;margin:0 var(--tp-pad) 18px 0;
            border:1px solid var(--tp-border);border-radius:9px;padding:18px;font-size:14px;
          }
          & #tpAnnualReport strong {font-size:18px}
          & #tpAnnualReport p {margin:7px 0}
          & #tpAnnualReport p:is(:nth-of-type(3),:nth-of-type(6)) {margin:12px 0}
          & #tpAnnualStatus {color:#814507}
        }
      }
      @media(max-width:850px) {
        #tpAnnualDialog #tpAnnualMatch .tpMatchSave {float:none;margin-bottom:8px}
      }
      @media(max-width:700px) {
        #tpAnnualDialog[id] {width:calc(100vw - 12px)}
        #tpAnnualDialog header::before,#tpAuthorizationLookupPopup::before,
        #popup_master_util_loading_content:has(.tp-cpr-lookup-action)::before {font-size:15px}
        #tpAnnualDialog[id] header::before {content:"";padding-left:50px}
        #tpAnnualDialog[id] header h2 {border:0;padding:0;font-size:16px}
        #tpAnnualDialog[id] :is(th,td) {padding:9px;font-size:14px}
        #tpAnnualDialog #tpAnnualReport:not([hidden]) {display:block}
        #tpAnnualDialog #tpAnnualReport > p {margin:9px 0}
        #tpAnnualDialog #tpAnnualMatch .tpMatchCandidates:not(:empty) {display:block}
        #tpAnnualDialog #tpAnnualMatch .tpMatchCandidates a {display:block;padding-top:0}
        #tpAuthorizationLookupPopup #tpAuthorizationLookupPopupTitle {font-size:21px}
        #tpAuthorizationLookupPopup #tpAuthorizationCandidates > div {display:block}
        #tpAuthorizationLookupPopup #tpAuthorizationCandidates button {margin-top:8px}
        #tpAuthorizationLookupPopup #tpAuthorizationLookupDetails:not([hidden]) {gap:12px;padding:12px}
      }
      @media(max-width:420px) {
        #tpAuthorizationLookupPopup::before {content:"Autorisation"}
        #popup_master_util_loading_content:has(.tp-cpr-lookup-action)::before {content:"CPR-opslag"}
      }
    `;
  }
  // Fixed paths only. No account data or diagnostic content enters SVG or HTML.
  function settingsIcon(kind) {
    const paths = {
      gear:'M10 2h4l.7 2.4 2.4 1.4 2.6-.6 2.1 3.6L20 11v2l1.8 2.2-2.1 3.6-2.6-.6-2.4 1.4L14 22h-4l-.7-2.4-2.4-1.4-2.6.6-2.1-3.6L4 13v-2L2.2 8.8l2.1-3.6 2.6.6 2.4-1.4z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
      week:'M3 5h18v16H3z M7 3v4m10-4v4M3 10h18M7 14h2m3 0h2m3 0h1M7 17h2m3 0h2',
      pulse:'M2 12h5L10 3l4 18 3-9h5',
      history:'M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l4 2',
      lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 15v2',
      phone:'M5 3h4l1 5-2 2c1 3 3 5 6 6l2-2 5 1v4a2 2 0 0 1-2 2C10 21 3 14 3 5a2 2 0 0 1 2-2z'
    };
    const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
    icon.setAttribute('viewBox','0 0 24 24');
    icon.setAttribute('width','20');
    icon.setAttribute('height','20');
    icon.setAttribute('class','tpSettingsIcon');
    icon.setAttribute('aria-hidden','true');
    const path=document.createElementNS(icon.namespaceURI,'path');
    path.setAttribute('d',paths[kind]);
    icon.append(path);
    return icon;
  }

  function settingsHeader(dialog,kind) {
    const bar=document.createElement('header');
    const close=dialog.querySelector('button[aria-label="Luk"]');
    const title=document.createElement('strong');
    title.textContent='TP Notifikationer';
    bar.append(settingsIcon(kind),title);
    if (close) bar.append(close);
    dialog.prepend(bar);
  }

  function settingsRow(parent,fields,head=false) {
    const line=document.createElement('div');
    line.className=head?'tpDataLine tpDataHead':'tpDataLine';
    line.setAttribute('role','row');
    for (const [index,value] of fields.entries()) {
      const field=document.createElement('span');
      field.setAttribute('role',head?'columnheader':'cell');
      field.textContent=value;
      if (!head) field.dataset.label=parent.firstElementChild.children[index].textContent;
      line.append(field);
    }
    parent.append(line);
    return line;
  }

  function initPanelSettings(panel) {
    // The existing menu is created lazily by the gear button.
    panel.querySelector('#tpGearBtn').addEventListener('click',()=>{
      const menu=document.getElementById('tpMenu');
      if (!menu || menu.style.display==='none') return;
      let size=menu.querySelector('#tpPanelSize');
      if (!size) {
        menu.querySelector('header').prepend(settingsIcon('gear'));
        menu.querySelector('.tpPrefWeek h3').prepend(settingsIcon('week'));
        const view=document.createElement('section');
        view.className='tpPrefView';
        view.innerHTML='<h3>Visning</h3><div class="tpPrefRow tpPrefSpace"><div><b>Husker panelstørrelse</b><small>Mini eller kompakt</small></div><span id="tpPanelSize"></span></div>';
        menu.querySelector('#tpUpdateSection').after(view);
        size=view.querySelector('#tpPanelSize');
      }
      size.textContent=panel.dataset.collapsed==='true'?'Mini':'Kompakt';
    });
  }

  function settingsStyles() {
    return `
      :is(#tpMenu,#tpIPnordicGuide,dialog:is(#tpDiagDialog,#tpDiagSharingDialog,#tpEventJournalDialog,#tpDeliveryStatus)) {
        --tp-ink:#163249;--tp-blue:#12547a;--tp-stroke:#d8e3ea;--tp-pale:#f3f7fa;--tp-muted:#536e80;
        box-sizing:border-box; border:1px solid #b5cddc !important; color:var(--tp-ink) !important;
        border-radius:10px !important; box-shadow:0 10px 38px #12354b38 !important;
        background:#fff !important; padding:0 !important; font:15px/1.45 "Segoe UI",Arial,sans-serif !important;
        font-variant-numeric:tabular-nums !important; text-align:left; overflow-wrap:anywhere; overscroll-behavior:contain;
        & *{box-sizing:border-box;font-family:inherit}
        & > header, & > footer {width:auto;height:auto;margin:0;box-shadow:none;float:none;inset:auto}
        & > footer {position:static}
        & > header{
          position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:10px;justify-content:flex-start;
          min-height:53px;padding:8px 18px !important;color:#fff !important;background:#113752 !important;
          font:650 17px/1.3 "Segoe UI",Arial,sans-serif;letter-spacing:-.25px;border:0;
        }
        & > header strong{font:inherit;color:inherit}
        & .tpSettingsIcon{flex:none;width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
        & :is(button,select,input[type=password]){
          min-height:36px;max-width:100%;margin:0;padding:7px 12px;border:1px solid #bfd0dd;
          border-radius:6px;box-shadow:none;background:white;color:var(--tp-blue);cursor:pointer;
          font:600 14px/1.35 "Segoe UI",Arial,sans-serif;white-space:normal;
        }
        & :is(select,input[type=password]){color:var(--tp-ink);font-weight:400}
        & input[type=password]{cursor:text}
        & button:hover:not(:disabled){background:#e8f3fa}
        & button:disabled{opacity:.65;cursor:default}
        & :is(#tpSaveUserKeyMenu,#tpIPnordicStartTest:not(:disabled),[data-enable],.tpActionPrimary){
          color:white !important;background:var(--tp-blue) !important;border-color:var(--tp-blue) !important;
        }
        & :is(#tpSaveUserKeyMenu,#tpIPnordicStartTest,[data-enable],.tpActionPrimary):hover:not(:disabled){background:#0b4060 !important}
        & > header button{
          flex:none;display:grid;place-items:center;float:none !important;margin:0 -5px 0 auto !important;
          width:32px !important;height:32px !important;min-height:32px !important;font-size:23px !important;
          font-weight:400;line-height:1 !important;border:none !important;padding:0 !important;
          color:white !important;background:transparent !important;
        }
        & > header button:hover:not(:disabled){background:#ffffff25 !important}
        & :focus-visible{outline:2px solid #287ca5;outline-offset:1px}
        & > header :focus-visible{outline-color:white}
      }
      #tpMenu {
        width:min(421px,100vw - 16px);
        & > section {padding:13px 20px}
        & > section + section {border-color:var(--tp-stroke)}
        & h3 {display:flex;gap:8px;align-items:center;font-size:16px;font-weight:650}
        & h3 .tpSettingsIcon {width:18px;height:18px}
        & :is(p,small,a,summary,.tpPrefLabel) {font-size:14px}
        & .tpPrefRow{gap:7px}
        & #tpUpdateSection {background:white}
        & #tpUpdateSection details {margin-top:5px}
        & .tpPrefView h3 {text-transform:uppercase;letter-spacing:1.1px;font-size:12px;color:var(--tp-muted);margin-bottom:6px}
        & .tpPrefView b {font-weight:600}
        & #tpPanelSize {color:#126957;background:#e6f5f0;padding:4px 10px;font-size:13px;font-weight:600;border-radius:20px}
        & input[type=checkbox]{width:16px;height:16px;flex:none}
        & .tpPrefWeek {background:var(--tp-pale);padding-block:16px}
        & #tpWeeklyStatus:not(:empty) {flex-basis:100%;margin:3px 0;padding:9px 12px;background:#eaf4fb;color:var(--tp-blue);border-radius:7px;font-size:15px;font-weight:600}
        & #tpWeeklyStatus:is([data-state=current],[data-state=published]) {background:#e6f5f0;color:#13604f}
        & #tpWeeklyStatus:is([data-state=current],[data-state=published])::before {content:'✓';margin-right:9px}
        & #tpWeeklyStatus[data-state=unavailable] {background:#fff6e3;color:#8e5500}
        & #tpUserKeyMenu {width:100%;min-height:39px}
        & :is(button,a,summary,input){scroll-margin-block:58px 8px}
      }
      #tpIPnordicGuideBackdrop,dialog:is(#tpDiagDialog,#tpDiagSharingDialog,#tpEventJournalDialog,#tpDeliveryStatus)::backdrop{background:#13334a26 !important}
      dialog:is(#tpDiagDialog,#tpDiagSharingDialog,#tpEventJournalDialog,#tpDeliveryStatus) {
        max-height:calc(100vh - 32px) !important;
        & > strong {display:block;margin:17px 20px 14px;font-size:21px;letter-spacing:-.3px;font-weight:650}
        & > footer {display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between;align-items:center;border-top:1px solid var(--tp-stroke);background:var(--tp-pale);padding:13px 20px;color:var(--tp-muted);font-size:14px}
        & .tpDataLine{display:grid;grid-template-columns:var(--tp-cols);align-items:center;gap:9px;min-height:43px;padding:8px 20px;font-size:14px;border-top:1px solid #e0e9ef}
        & .tpDataHead{background:var(--tp-pale);min-height:34px;font-size:13px;color:var(--tp-muted);font-weight:600}
        & .tpDataLine span:last-child{text-align:right}
        & [role=table]:empty{display:none}
        & [role=status]{color:var(--tp-muted);font-size:14px}
      }
      #tpDiagDialog{width:758px !important;--tp-cols:68px 65px 1.05fr 1.05fr 1.5fr 76px}
      #tpEventJournalDialog{width:697px !important;--tp-cols:1.12fr 1.36fr 1.1fr 83px}
      #tpEventJournalDialog .tpFilters{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 20px 15px}
      #tpEventJournalDialog [data-status]{margin-left:auto}
      #tpEventJournalDialog [data-rows] [role=cell]:last-child{font:13px Consolas,monospace;color:#50697b}
      #tpDiagSharingDialog{
        width:498px !important;
        & > :is(div,label){display:block;margin:14px 20px;font-size:14px}
        & > label {font-weight:600}
        & input[data-token]{display:block;width:100%;margin:7px 0 10px}
        & .tpAboutSharing {background:#eaf4fb;color:var(--tp-blue);padding:14px 15px;border-radius:7px}
        & .tpAboutSharing b {display:block;font-size:15px;margin-bottom:4px}
      }
      #tpDeliveryStatus {
        width:1080px !important;background:#f2f7fa !important;
        & > header button[aria-label="Luk"] {margin-left:auto;background:transparent;color:#fff;min-width:36px;font-size:23px;border:0;padding:0}
        & > header span {border-left:1px solid #fff6;padding-left:13px;font-size:15px;white-space:nowrap}
        & .tpDriftIntro, & .tpDriftGrid {padding:20px 24px 0}
        & .tpDriftIntro {display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
        & .tpDriftIntro h2 {margin:0;color:#113752;font:700 25px/1.3 "Segoe UI",sans-serif}
        & small {display:block;color:#52697b;font-size:13px;line-height:1.55}
        & .tpDriftGrid {display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start;padding-bottom:18px}
        & .tpDriftGrid > section {background:#fff;border:1px solid #d5e0e8;border-radius:10px;overflow:hidden;min-width:0}
        & .tpDriftGrid [hidden] {display:none !important}
        & .tpDriftGrid footer {position:static;inset:auto;width:auto;height:auto;margin:0;float:none;background:transparent;box-shadow:none}
        & .tpDriftGrid .tpDriftTabs, & .tpDriftGrid footer {display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 10px}
        & .tpDriftGrid .tpDriftTabs button {border:0;border-bottom:3px solid transparent;border-radius:0;font-size:14px;padding:7px 8px}
        & .tpDriftGrid .tpDriftTabs button[aria-pressed=true] {border-bottom-color:#127bb0}
        & .tpDriftGrid :is(.tpDriftTabs button,summary):hover {background:#e8f4fa}
        & .tpDriftGrid :is(.tpSourceState,.tpDriftChannel,#tpDriftAccount) {display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:10px 16px;border-top:1px solid var(--tp-stroke)}
        & .tpDriftGrid :is(.tpSourceState,.tpDriftChannel,#tpDriftAccount) > div {min-width:0}
        & #tpDriftAccount span {display:block;font-size:14px;overflow-wrap:anywhere}
        & .tpDriftChannel span {color:#505f75;font-weight:600;font-size:13px}
        & .tpDriftGrid #tpIPnordicStatus {color:#505f75 !important}
        & .tpSourceDetails .tpDriftChannel [data-current=true]{color:#126957}
        & .tpDriftGrid footer {border-top:1px solid var(--tp-stroke);justify-content:space-between}
        & .tpDriftGrid p {font-size:14px;margin:6px 0 11px}
        & .tpDriftGrid > section > section > p {color:#805000;font-size:13px;margin:8px 16px}
        & .tpDriftGrid > section:last-child > :is(div,p) {margin:0 16px 12px}
        & .tpDriftGrid .tpDriftHead {margin:0 0 14px !important;padding:13px 16px;border-bottom:1px solid var(--tp-stroke);font-size:18px;font-weight:700}
        & .tpDriftAnswer {background:#f2f7fa;color:#29485f;padding:12px;border-radius:7px}
        & .tpDriftCritical {margin:12px 16px 0;padding:12px;border-radius:7px;background:#fff0ee;color:#972836;font-weight:600}
        & .tpDriftGrid :is(.tpSourceDetails,.tpDeliveryDetails) {margin:10px 16px 14px;overflow-wrap:anywhere;color:#163249}
        & .tpDriftGrid summary {padding:6px 0;color:#12547a}
        & .tpDriftGrid details > summary:focus-visible {outline:2px solid #127bb0}
        & .tpDriftGrid .tpDriftIncoming {border-top:1px solid var(--tp-stroke);padding-top:12px;color:#163249}
        & .tpDriftIncoming > strong {display:block;margin-bottom:6px;font-size:16px}
        & .tpDriftIncoming div {display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 12px;padding:3px 0;font-size:14px}
        & .tpDriftIncoming div > :last-child {margin-left:auto;font-variant-numeric:tabular-nums;font-weight:600}
        & .tpDriftIncoming summary {font-size:14px}
        & details {margin:9px 0;color:#12547a}
        & details summary {cursor:pointer;font-size:14px;font-weight:600}
        & details > div {padding:9px 0}
        & details > div > small {display:inline-block;margin-right:10px}
        & .tpDriftStep {display:flex;gap:12px;align-items:baseline;color:#113752;font-size:14px}
        & .tpDriftStep time {color:#52697b;flex-shrink:0;font-size:13px}
        & .tpDriftStep b {padding:8px 0 8px 13px;border-left:2px solid #84bec4}
        @media(max-width:850px) {
          & .tpDriftGrid {grid-template-columns:1fr}
          & .tpDriftIntro, & .tpDriftGrid {padding:12px 10px 0}
          & .tpDriftGrid .tpDriftTabs button {font-size:13px;padding:6px}
          & .tpDriftIntro h2 {font-size:20px}
          & .tpDriftGrid :is(.tpSourceState,.tpDriftChannel,#tpDriftAccount) {padding:9px 12px}
        }
        & > :is(p,div){padding:12px 20px !important;margin:0;border-top:1px solid var(--tp-stroke)}
        & > p[style] {background:#fff0ee;color:#972836 !important}
        & > div > p {margin:0 0 11px !important}
        & > .tpSourceState {display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}
        & .tpSourceState small {display:block;color:#52697b;font-size:13px}
        & .tpSourceState span {color:#805000;font:600 13px/1.4 "Segoe UI",Arial,sans-serif}
        & .tpSourceState [data-current=true]{color:#126957}
        & .tpRetryNote {background:#fff6e3;color:#805000;font-size:14px;border-radius:7px;padding:12px 14px}
        & .tpRetryNote strong {display:block;margin-bottom:3px;font-size:15px}
        & > div button {margin:4px 6px 0 0 !important}
        & > .tpActionPrimary {display:block;margin:14px 20px 16px auto !important}
      }
      #tpPanelBody #tpRuntimeWarning[role=alert],body > #tpRuntimeWarning[role=alert]{
        color:#972836 !important;background:#fff0ee !important;padding:10px 12px !important;
        font:13px/1.4 "Segoe UI",Arial,sans-serif !important;border-radius:7px;margin:6px 0 !important;
      }
      #tpIPnordicGuideBackdrop #tpIPnordicGuide {
        width:600px;
        & .tp-ip-step{padding:15px 20px;border-color:var(--tp-stroke)}
        & .tp-ip-step-title{font-size:16px;font-weight:650;flex-wrap:wrap;gap:9px}
        & .tp-ip-step-number{background:var(--tp-blue);font-size:13px;width:23px;height:23px}
        & .tp-ip-state{font-size:14px}
        & .tp-ip-state[data-state=success]{color:#126957}
        & .tp-ip-state[data-state=error]{color:#972836}
        & .tp-ip-state[data-state=warning]{color:#8e5500}
        & .tp-ip-settings{background:#eaf4fb;border:0;border-radius:7px;padding:12px 14px;color:var(--tp-blue);font-size:14px}
        & .tp-ip-settings span::before{color:#126957}
        & :is(.tp-ip-path,#tpIPnordicTestText,#tpIPnordicConnectionText){font-size:14px;color:var(--tp-muted)}
        & #tpIPnordicGuideLogin:not([hidden]){display:inline-block;margin:8px 10px 0 0;color:var(--tp-blue);white-space:nowrap;font-size:14px}
        & #tpIPnordicGuideRetry{margin-top:8px}
        & #tpIPnordicGuideFooter{padding:13px 20px;background:var(--tp-pale)}
        & .tp-ip-actions{gap:8px}
      }
      @media(max-width:680px){
        :is(#tpDiagDialog,#tpEventJournalDialog) .tpDataLine:not(.tpDataHead){
          display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 10px;padding:10px 14px;
        }
        :is(#tpDiagDialog,#tpEventJournalDialog) .tpDataLine.tpDataHead{display:none}
        :is(#tpDiagDialog,#tpEventJournalDialog) .tpDataLine [role=cell]{text-align:left}
        :is(#tpDiagDialog,#tpEventJournalDialog) .tpDataLine [role=cell]::before{
          content:attr(data-label);display:block;font-weight:600;font-size:12px;color:var(--tp-muted)
        }
        #tpMenu > section {padding:12px}
        #tpIPnordicGuideBackdrop #tpIPnordicGuide .tp-ip-step {padding:12px}
      }
    `;
  }

  // Everything in this view is a local snapshot. Read the site identity on demand
  // without changing phone ownership, recipient preferences or diagnostic payloads.
  function driftAccount(dialog, parent, phone, right) {
    const row = document.createElement('div');
    row.id = 'tpDriftAccount';
    row.innerHTML = '<div><strong>SharePoint-konto</strong><span translate="no" role="status"></span><small></small></div><button type="button">Tjek igen</button>';
    parent.after(row);
    const value = row.querySelector('span'), when = row.querySelector('small'), button = row.querySelector('button');
    const calls = document.createElement('div');
    calls.className = 'tpDriftIncoming';
    calls.setAttribute('role','group');
    calls.setAttribute('aria-label','Indgående opkald');
    right.append(calls);
    const setup = phone.querySelector('#tpIPnordicStatus');
    const setupButton = phone.querySelector('#tpIPnordicSetupBtn');
    let revision = 0, expiry, refreshTimer, confirmedEmail = '', validUntil = 0;
    const invalidate = () => {
      revision++;
      clearTimeout(expiry);
      clearInterval(refreshTimer);
      confirmedEmail = '';
      validUntil = 0;
      driftPhoneSnapshot(calls,phone,null,false);
      renderPhoneSetup(setup,setupButton,'');
      value.textContent = 'Konto ikke bekræftet';
      when.textContent = '';
      button.disabled = false;
    };
    const refresh = () => {
      if (!confirmedEmail) return;
      if (!dialog.open || !dialog.isConnected || document.hidden || now() >= validUntil) { invalidate(); return; }
      let health;
      try { health = getPhoneHealth(confirmedEmail); } catch (_) { health = null; }
      driftPhoneSnapshot(calls,phone,health,true);
      renderPhoneSetup(setup,setupButton,confirmedEmail,'ready');
    };
    setup._tpRefresh = state => {
      // A late response from a previous identity must not restore its details.
      if (state === 'login' || (state === 'account' && confirmedEmail !== incomingCallUserEmail)) invalidate();
      else refresh();
    };
    const onStorage = event => {
      if (event.key === null) invalidate();
      else if (event.key === PHONE_HEALTH_KEY) refresh();
    };
    const close = () => {
      invalidate();
      delete setup._tpRefresh;
      document.removeEventListener('visibilitychange', invalidate);
      window.removeEventListener('pagehide', invalidate);
      window.removeEventListener('storage', onStorage);
    };
    dialog.addEventListener('close', close, {once:true});
    document.addEventListener('visibilitychange', invalidate);
    window.addEventListener('pagehide', invalidate);
    window.addEventListener('storage', onStorage);
    async function check() {
      invalidate();
      if (document.hidden) return;
      const request = revision;
      button.disabled = true;
      value.textContent = 'Kontrollerer konto…';
      const url = TP_CALL_QUEUE.spSite.replace(/\/$/,'') + '/_api/web/currentuser?$select=Email';
      const current = () => request === revision && dialog.isConnected && dialog.open && !document.hidden;
      try {
        const response = await gmRequest({url,trace:{step:'drift',checkId:diagnostics.nextCheck()},headers:{Accept:'application/json;odata=nometadata','Cache-Control':'no-cache'}});
        if (!current()) return;
        const email = sharePointAccountEmail(response,url);
        value.textContent = email;
        when.textContent = 'Bekræftet kl. ' + new Date().toLocaleTimeString('da-DK');
        confirmedEmail = email.toLowerCase();
        validUntil = now()+60000;
        expiry = setTimeout(invalidate,60000);
        // A storage event only reaches other tabs. On the writing tab re-read
        // the local summary while the confirmed account remains visible.
        refreshTimer = setInterval(refresh,TP_CALL_QUEUE.pollMs);
        refresh();
      } catch (error) {
        if (current()) value.textContent = isIncomingCallLoginError(error) ? 'Log ind på SharePoint' : 'Kunne ikke bekræfte kontoen';
      } finally { if (current()) button.disabled = false; }
    }
    button.addEventListener('click',check);
    return check;
  }

  function driftPhoneSnapshot(calls,phone,health,verified) {
    const expanded = calls.querySelector('details')?.open;
    const focused = calls.querySelector('summary:focus');
    const heading = document.createElement('strong');
    heading.textContent = 'Indgående opkald';
    calls.replaceChildren(heading);
    const flag = phone.querySelector('span');
    flag.dataset.current = 'false';
    flag.removeAttribute('title');
    const current = now();
    const valid = t => Number.isSafeInteger(t) && t>0 && t<=current;
    if (!verified || !health || ![health.checkedAt,health.receivedAt,health.handledAt,health.errorAt].some(valid)) {
      flag.textContent = verified?'Ikke målt':'Afventer konto';
      const empty = document.createElement('small');
      empty.textContent = verified?'Ingen målinger for denne konto.':'Bekræft SharePoint-kontoen for at se telefonstatus.';
      calls.append(empty);
      return;
    }
    const recent = phoneStatusFresh(health.checkedAt,current);
    flag.textContent = health.pendingLookup ? 'Afventer nummeropslag' : health.waiting ? (health.delayed ? 'Forsinket · prøver igen' : 'Kræver kontrol')
      : recent ? 'Kø læst' : 'Afventer kontrol';
    if (recent && !health.waiting) {
      flag.dataset.current = 'true';
      flag.title = 'SharePoint svarer. Seneste modtagne opkald vises under Indgående opkald.';
    }
    const issue = {
      queue:'Køen kunne ikke læses',login:'Log ind på SharePoint',lookup:'Nummeropslag mislykkedes',
      busy:'Flerfanelåsen var optaget',missing:'Nummer mangler',time:'Opkaldstidspunkt mangler eller er ugyldigt',exhausted:'Ingen flere forsøg'
    };
    const line = (label,at,container=calls) => {
      const row = document.createElement('div'), title = document.createElement('span');
      title.textContent = label;
      const stamp = document.createElement(valid(at)?'time':'span');
      if (valid(at)) {
        const date = new Date(at);
        stamp.dateTime = date.toISOString();
        const today = date.toDateString()===new Date(current).toDateString();
        stamp.textContent = (today?'':date.toLocaleDateString('da-DK')+' ') + date.toLocaleTimeString('da-DK');
      } else stamp.textContent = '–';
      row.append(title,stamp);
      container.append(row);
    };
    line('Seneste køkontrol',health.checkedAt);
    line('Seneste opkald i køen',health.receivedAt);
    line('Senest behandlet',health.handledAt);
    if (health.waiting || valid(health.errorAt)) {
      const history = document.createElement('details'), label = document.createElement('summary');
      label.textContent = 'Tekniske opkaldsdetaljer';
      history.open = !!expanded;
      history.append(label);
      line('Seneste fejl',health.errorAt,history);
      const detail = document.createElement('small');
      detail.textContent = Object.hasOwn(issue,health.error)?issue[health.error]:'Ukendt fejl';
      detail.dataset.waiting = String(!!health.waiting && !health.pendingLookup);
      detail.dataset.delayed = String(!!health.delayed);
      history.append(detail);
      calls.append(history);
      if (focused) label.focus({preventScroll:true});
    }
  }

  function paintDriftMail(line) {
    const mail = loadJson(MAIL_STATUS_KEY,{}) || {}, enabled = readMailChoice();
    clearTimeout(line._tpMailExpiry);
    const age = now()-mail.checkedAt;
    const recent = Number.isSafeInteger(mail.checkedAt) && mail.checkedAt>0 &&
      age>=0 && age<=TP_MAIL_PUSH.pollMs*3;
    const flag = line.querySelector('span'), detail = line.querySelector('small');
    const choice = document.getElementById('tpDriftMailChoice');
    const selection = enabled === null ? '–' : enabled ? 'Til' : 'Fra';
    if (choice && choice.textContent !== selection) choice.textContent = selection;
    const status = enabled === null ? 'Valg ikke gemt' : !enabled ? 'Fra' : !recent ? 'Afventer' : mail.issue === 'login' ? 'Log ind på SharePoint'
      : mail.issue === 'delayed' ? 'Forsinket · prøver igen'
      : mail.issue || mail.showLogin || mail.statusText === 'fejl' ? 'Kontrol fejlede'
      : mail.statusText === 'til' && mail.confirmed === true ? 'Opdateret' : 'Afventer';
    flag.textContent = status;
    flag.dataset.current = String(status === 'Opdateret');
    if (recent && enabled) line._tpMailExpiry = setTimeout(()=>{
      if (line.isConnected) paintDriftMail(line);
    },TP_MAIL_PUSH.pollMs*3-age+1);
    detail.textContent = recent && enabled && status !== 'Afventer'
      ? (status === 'Opdateret' ? 'Mailoversigt tjekket kl. ' : 'Status kl. ')+new Date(mail.checkedAt).toLocaleTimeString('da-DK') : 'Dit personlige valg';
  }

  function driftHistory(row, job) {
    const details = document.createElement('details'), summary = document.createElement('summary');
    summary.textContent = 'Vis teknisk forløb';
    details.append(summary);
    row.append(details);
    details.addEventListener('toggle',async () => {
      if (!details.open || details.dataset.read) return;
      details.dataset.read = '1';
      const body = document.createElement('div');
      details.append(body);
      const ref = job.diagnosticTrace;
      if (!eventJournal.validTrace(ref)) { body.textContent = 'Ingen sikker reference for denne afsendelse.'; return; }
      body.textContent = 'Henter lokale oplysninger…';
      try {
        const report = await eventJournal.report();
        if (!details.isConnected) return;
        const kind = {msg:'messages',int:'interest',mail:'mail'}[job.kind];
        // IndexedDB returns equal-millisecond events in random UUID order.
        // Within one attempt, initiation precedes a recorded result.
        const step = e => e.status==='queued' ? 0 : e.status==='sending' ? 1 : 2;
        const events = report.entries.filter(e=>e.trace===ref && e.stage==='delivery' && e.kind===kind).sort((a,b)=>a.at-b.at || (a.attempt??0)-(b.attempt??0) || step(a)-step(b));
        const labels = {queued:'I kø',sending:'Afsendelse startet',sent:'Accepteret af Pushover',unknown:'Uafklaret svar fra Pushover',
          retry:'Afventer nyt forsøg',waiting:'Afventer',blocked:'Stoppet',cancelled:'Annulleret',expired:'Udløbet'};
        body.replaceChildren();
        const lines = [];
        for (const e of events) {
          const line = document.createElement('div'), at = document.createElement('time'), stage = document.createElement('b');
          line.className = 'tpDriftStep';
          at.textContent = new Date(e.at).toLocaleTimeString('da-DK');
          at.title = new Date(e.at).toLocaleDateString('da-DK');
          stage.textContent = labels[e.status] || 'Ukendt trin';
          line.append(at,stage); body.append(line);
          lines.push(at.title+' '+at.textContent+' '+stage.textContent);
        }
        const note = document.createElement('p');
        note.textContent = events.length ? 'Kun kendte trin i køen. Visning på telefonen skal bekræftes dér.' : 'Ingen gemte trin med denne reference.';
        if (report.truncated || !report.storageAvailable) note.textContent += ' Loggen kan være ufuldstændig.';
        const copy = document.createElement('button'), caption = document.createElement('small');
        copy.type = 'button'; copy.textContent = 'Kopiér status';
        caption.textContent = 'Reference · ' + ref.slice(0,8).toUpperCase();
        copy.onclick = async () => {
          try {
            await navigator.clipboard.writeText(['TP '+TP_VERSION,ref,...lines].join('\n'));
            copy.textContent = 'Kopieret';
          } catch (_) { copy.textContent = 'Kunne ikke kopiere'; }
        };
        body.append(note,caption,copy);
      } catch (_) { body.textContent = 'Forløbet kunne ikke hentes.'; }
    });
  }

  function paintDriftActions(dialog,issues) {
    let action = dialog.querySelector('.tpDriftCritical');
    if (!issues.length) { action?.remove(); return; }
    if (!action) {
      action = document.createElement('section');
      action.className = 'tpDriftCritical';
      dialog.querySelector('.tpDriftIntro').after(action);
    }
    const text = issues.join(' ');
    if (action.textContent !== text) action.textContent = text;
  }

  function driftPushChoice(key) {
    try {
      const choice = localStorage.getItem(key);
      if (choice === 'true') return 'Til';
      if (choice === null || choice === 'false') return 'Fra';
    } catch (_) {}
    return '–';
  }

  function driftLayout(dialog, snapshot, warnings) {
    const {jobs,available} = snapshot;
    dialog.setAttribute('aria-label','Drift og notifikationer');
    const heading = dialog.querySelector(':scope > strong');
    heading.remove();
    const bar = dialog.querySelector('header');
    const label = document.createElement('span');
    label.textContent = 'Drift';
    bar.append(label);
    const close = document.createElement('button');
    close.type = 'button';close.setAttribute('aria-label','Luk');close.textContent = '×';
    close.addEventListener('click',()=>dialog.close());
    bar.append(close);
    const intro = document.createElement('section'), grid = document.createElement('section');
    intro.className = 'tpDriftIntro';
    const leader = getLeader();
    intro.innerHTML = '<div><h2>Drift og notifikationer</h2><small></small></div>';
    intro.querySelector('small').textContent = 'Version ' + TP_VERSION + ' · ' + (isLeader() ? 'Denne fane styrer kontrollerne' :
      leader?.until > now() ? 'En anden fane styrer kontrollerne' : 'Afventer en ansvarlig fane');
    const button = (parent,text,action) => {
      const item = document.createElement('button');
      item.type='button'; item.textContent=text; item.addEventListener('click',action); parent.append(item);
      return item;
    };
    const open = action => () => { dialog.close(); action(); };
    button(intro,'Indstillinger',open(()=>document.getElementById('tpGearBtn')?.click()));
    grid.className = 'tpDriftGrid';
    const left = document.createElement('section'), right = document.createElement('section');
    // Temponizer reserves the nav element for its absolutely positioned sidebar.
    const nav = document.createElement('div'), channels = document.createElement('section'), week = document.createElement('section');
    nav.className = 'tpDriftTabs';
    nav.setAttribute('role','navigation');
    nav.setAttribute('aria-label','Visninger i Drift');
    const select = weekly => {
      week.hidden = !weekly; channels.hidden = weekly;
      buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===Number(weekly))));
    };
    const buttons = [button(nav,'Kanaler',()=>select(false)),button(nav,'Ugerapport',()=>select(true))];
    button(nav,'Hændelser · 7 dage',open(()=>void eventJournal.show()));
    const summary = document.createElement('div');
    summary.className = 'tpDriftHead';
    summary.textContent = 'Pushover-afsendelser';
    const fold = (name,text) => {
      const details = document.createElement('details'), label = document.createElement('summary');
      details.className = name;
      label.textContent = text;
      details.append(label);
      return details;
    };
    const sources = fold('tpSourceDetails','Tekniske detaljer');
    const deliveries = fold('tpDeliveryDetails','Afsendelsesdetaljer');
    const lead = document.createElement('div');
    lead.className = 'tpDriftAnswer';
    lead.textContent = 'Du kan se modtagne notifikationer i Pushover på telefonen.';
    right.append(summary,lead,deliveries);
    const add = (kind,status,description,active=false,container=channels)=>{
      const line=document.createElement('div');
      line.className='tpDriftChannel';
      const col=document.createElement('div'),title=document.createElement('strong'),sub=document.createElement('small'),flag=document.createElement('span');
      title.textContent=kind;sub.textContent=description;flag.textContent=status;
      flag.dataset.current=String(active);
      col.append(title,sub);line.append(col,flag);container.append(line);
      return line;
    };
    const count = jobs.length;
    const expired = jobs.filter(j=>j.status==='expired').length;
    const pending = jobs.some(j=>j.status==='unknown' || j.status==='blocked');
    add('Pushover',!available?'Ukendt':pending?'Kræver kontrol':expired?'Udløbet':count?'Afventer':'Ingen i kø',
      !available?'Køen kunne ikke læses':expired ? expired + ' udløbet' + (count>expired ? ' · ' + (count-expired) + ' øvrige' : '') : count ? count+' i kø eller til kontrol':'Ingen kendte afsendelser afventer',available&&!count,deliveries);
    for (const [label,key] of [['Beskeder','tpPushEnableMsg'],['Interesser','tpPushEnableInt']]) {
      const line = add(label,driftPushChoice(key),'Dit valg af Pushover-notifikationer');
      line.querySelector('span').id = 'tpDriftChoice_' + key;
    }
    const mailChoice = readMailChoice();
    add('Mailnotifikationer',mailChoice === null ? '–' : mailChoice ? 'Til' : 'Fra',
      'Dit valg af Pushover-notifikationer').querySelector('span').id = 'tpDriftMailChoice';
    const mail = add('Mailoversigt','Afventer','Dit personlige valg',false,sources);
    mail.id = 'tpDriftMail';
    dialog.addEventListener('close',()=>clearTimeout(mail._tpMailExpiry),{once:true});
    paintDriftMail(mail);
    const phone = add('Telefon','Afventer konto','Opkaldskø i SharePoint');
    const setup = document.createElement('b');
    setup.id = 'tpIPnordicStatus';
    phone.querySelector('strong').append(' · ',setup);
    const setupButton = button(phone,'Opsæt',open(()=>void openIPnordicSetupGuide()));
    setupButton.id = 'tpIPnordicSetupBtn';
    setupButton.title = 'Åbn telefonopsætning og telefontest';
    const envelope=document.getElementById('tpHandoverBtn')?.title;
    add('Overlevering',/Kunne ikke opdatere/.test(envelope||'')?'Afventer':'Konvolut',envelope||'Ingen bekræftet status');
    channels.append(sources);
    add('Ugerapport',weeklyStatusLabels[weeklyStatus] || 'Ukendt','Seneste status i denne fane',['current','published'].includes(weeklyStatus),week);
    const footer = document.createElement('footer');
    button(footer,'Vis teknisk log',open(()=>diagnostics.show()));
    button(footer,'Hent rapport',()=>diagnostics.download());
    left.append(nav,channels,week,footer);
    select(false);
    const check = driftAccount(dialog,nav,phone,right);
    const title = document.createElement('strong'), hint = document.createElement('small');
    const unknown = jobs.some(j=>j.status==='unknown');
    title.textContent = !available?'Køen kan ikke læses':unknown?'Kvitteringen mangler':pending?'En afsendelse er stoppet':
      expired?'Udløbet afsendelse':warnings?'Kontrollér kilderne':count?'Afsendelse afventer':'Ingen kendte afsendelser afventer';
    hint.textContent = unknown?'Tjek Pushover på telefonen. Scriptet sender ikke automatisk igen.':
      pending?'Kontrollér årsagen og Pushover, før du prøver igen.':expired?'Udløbne afsendelser sendes ikke igen. Kontrollér den oprindelige hændelse i Temponizer.':warnings?'Vent på næste kontrol. Se også den tekniske log, hvis problemet fortsætter.':
      'Modtagelse på telefonen kan kun bekræftes dér.';
    deliveries.append(title,hint);
    if(count > 20) deliveries.append('Viser de seneste 20 af ' + count);
    for (const item of [...dialog.children]) {
      if (item === bar) continue;
      const source = item.classList.contains('tpSourceState') || item.dataset.sourceNote;
      (source ? sources : deliveries).append(item);
    }
    dialog.append(intro);
    paintDriftActions(dialog,criticalDriftIssues(snapshot));
    grid.append(left,right);dialog.append(grid);
    return check;
  }

  // Guides 01, 08 and 09. State, hotkeys and focus belong to the existing controls.
  function initPanelAppearance(panel) {
    const title = panel?.querySelector('#tpHeader > div:first-child');
    if (!title || document.getElementById('tpAppearanceStyles')) return;
    title.title = 'TP Notifikationer';
    const name = document.createElement('span');
    name.className = 'tpFullName';
    name.textContent = ' Notifikationer';
    title.replaceChildren('TP',name);

    const glyph = (d,cls = '') => {
      const node = document.createElementNS('http://www.w3.org/2000/svg','svg');
      node.setAttribute('viewBox','0 0 24 24');
      node.setAttribute('aria-hidden','true');
      if (cls) node.setAttribute('class',cls);
      const path = document.createElementNS(node.namespaceURI,'path');
      path.setAttribute('d',d);
      node.append(path);
      return node;
    };
    panel.querySelector('#tpGearBtn > svg').replaceWith(settingsIcon('gear'));
    panel.querySelector('#tpHandoverBtn > svg').replaceWith(glyph('M3 5h18v14H3z M3 6l9 7 9-7'));
    const reminder = panel.querySelector('#tpHandoverReminder > svg');
    if (reminder) reminder.replaceWith(glyph('M5 10a7 7 0 0 1 14 0c0 5 2 6 2 7H3c0-1 2-2 2-7m5 10q2 3 4 0','tpReminderIcon'));
    const sms = panel.querySelector('#tpSMSStatus');
    sms.before(glyph('M3 6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H9l-6 4z M7 8h10M7 12h7','tpChannelIcon'));
    const style = document.createElement('style');
    style.id = 'tpAppearanceStyles';
    style.textContent = `
      #tpPanel {
        --tp-ink:#163249;--tp-blue:#12547a;--tp-line:#dbe4ea;--tp-navy:#113752;
        font:12px/1.25 "Segoe UI",Arial,sans-serif !important;
        font-variant-numeric:tabular-nums !important;
        color:var(--tp-ink);text-align:left;width:220px;box-sizing:border-box;
        padding:0 !important;border:1px solid #c1d3df !important;
        box-shadow:0 5px 17px #12364c29 !important;
      }
      #tpPanel[data-collapsed=true] {width:168px;border:0 !important;box-shadow:0 5px 17px #12364c35 !important}
      #tpPanel #tpHeader {
        height:34px;padding:0 4px 0 9px;gap:0 !important;margin:0 !important;
        border-radius:7px 7px 0 0;background:var(--tp-navy);color:#fff;
      }
      #tpPanel #tpHeader>div:first-child {letter-spacing:-.3px;font:700 12.5px/1.25 "Segoe UI",Arial,sans-serif;flex:1}
      #tpPanel #tpHeader>div:last-child {display:contents !important}
      #tpPanel #tpHeader button,#tpPanel #tpPollingHealth {
        position:relative;display:grid;place-items:center;box-sizing:border-box;
        color:white;background:transparent;width:25px;height:26px;
        border:0;border-radius:5px;flex:none !important;
      }
      #tpPanel #tpHeader button>svg {width:16px;height:16px}
      #tpPanel #tpHeader #tpHandoverBtn {margin-left:2px}
      #tpPanel #tpHeader #tpHandoverBtn>svg {width:17px;height:17px}
      #tpPanel #tpPollingHealth,#tpPanel #tpCollapseBtn {font-size:0}
      #tpPanel #tpPollingHealth {width:25px !important}
      #tpPanel[data-collapsed=true] #tpPollingHealth {width:30px !important}
      #tpPanel #tpPollingHealth::before {
        content:"";width:15px;height:15px;background:#d8e8f2;
        mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M2 12h5L10 3l4 18 3-9h5' stroke='black' stroke-width='1.8' fill='none' stroke-linejoin='round' stroke-linecap='round'/%3E%3C/svg%3E") center/contain no-repeat;
      }
      #tpPanel #tpPollingHealth[data-state=warning]::after {
        content:"!";position:absolute;top:-2px;right:0;color:#fff;background:#bf2635;
        border-radius:50%;width:13px;height:13px;font:700 11px/13px "Segoe UI",sans-serif;text-align:center;
        box-shadow:0 0 0 1px #fff;forced-color-adjust:none;
      }
      #tpPanel #tpCollapseBtn::before,#tpPanel[data-collapsed=true] #tpCollapseBtn::after {
        content:"";width:11px;height:1.5px;border-radius:2px;background:currentColor;grid-area:1/1;position:absolute;inset:0;margin:auto
      }
      #tpPanel #tpCollapseBtn::after {transform:rotate(90deg)}
      #tpPanel #tpPollingHealth::before {grid-area:1/1;position:absolute;inset:0;margin:auto}
      #tpPanel #tpHeader #tpPollingHealth,#tpPanel #tpHeader #tpCollapseBtn {line-height:0;grid-template-rows:1fr 0;grid-template-columns:1fr}
      #tpPanel #tpHandoverBadge {
        min-width:13px !important;height:13px !important;top:-1px !important;right:0 !important;
        padding:0 2px !important;background:#bb2f3b !important;font:600 10px/13px "Segoe UI",Arial,sans-serif !important;
        box-shadow:none !important;
      }
      #tpPanel #tpHandoverReminder {
        width:13px !important;height:13px !important;bottom:0 !important;left:-1px !important;
        padding:1px !important;background:#ffcd5b !important;box-shadow:none !important;
      }
      #tpPanel .tpReminderIcon,#tpPanel .tpChannelIcon {
        fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;
        flex:none;width:16px;height:16px;
      }
      #tpPanel #tpHeader #tpUpdateBadge {right:0;top:-3px}
      #tpPanel .tpReminderIcon {width:11px;height:11px;color:#503400}
      #tpPanel[data-collapsed=true] #tpHeader {
        justify-content:space-between;height:36px;border-radius:8px;padding:0 4px 0 7px;
      }
      #tpPanel[data-collapsed=true] #tpHeader>div:first-child {
        flex:none;letter-spacing:-.25px;padding:0 4px;font:700 14px/1 "Segoe UI",Arial,sans-serif;
      }
      #tpPanel[data-collapsed=true] .tpFullName {display:none}
      #tpPanel[data-collapsed=true] #tpHeader button,#tpPanel[data-collapsed=true] #tpPollingHealth {width:30px;height:30px}
      #tpPanel[data-collapsed=true] #tpHeader button>svg,#tpPanel[data-collapsed=true] #tpPollingHealth::before {width:17px;height:17px}
      #tpPanel[data-collapsed=true] #tpHandoverBadge {
        min-width:15px !important;height:15px !important;top:-3px !important;border:1px solid white;
        font-weight:700 !important;background:#bd3140 !important;
      }
      #tpPanel #tpHeader button:is(:hover,[aria-expanded=true]:not(#tpCollapseBtn)),#tpPanel #tpPollingHealth:hover {background-color:#ffffff26}
      #tpPanel #tpHeader :focus-visible {outline:2px solid white;outline-offset:-1px}
      #tpPanelBody > div:not(#tpUpdateBar) {
        min-height:26px;box-sizing:border-box;gap:7px !important;margin:0 !important;
        padding:0 10px !important;white-space:normal !important;border:0 !important;
      }
      #tpPanelBody > div:not(#tpUpdateBar) + div {border-top:1px solid var(--tp-line) !important}
      #tpPanelBody label {gap:7px !important;min-height:24px;cursor:pointer}
      #tpPanelBody input[type=checkbox] {
        cursor:pointer;appearance:none;display:grid;place-items:center;box-sizing:border-box;
        border:1px solid #96aaba;border-radius:4px;width:15px;height:15px;flex:none;
        margin:0;padding:0;background:white;accent-color:var(--tp-blue);
      }
      #tpPanelBody input[type=checkbox]:checked {background:var(--tp-blue);border-color:var(--tp-blue)}
      #tpPanelBody input[type=checkbox]:checked::after {
        content:"";width:9px;height:4px;border:solid white;border-width:0 0 1.5px 1.5px;transform:translateY(-1px) rotate(-45deg);
      }
      @media(forced-colors:active){
        #tpPanelBody input[type=checkbox]{appearance:auto}
        #tpPanelBody input[type=checkbox]::after {display:none}
        #tpPanel #tpPollingHealth::before {forced-color-adjust:none;background:ButtonText}
        #tpPanel #tpHeader #tpCollapseBtn {display:inline-flex;align-items:center;justify-content:center;font:20px/1 "Segoe UI",Arial,sans-serif}
        #tpPanel #tpHeader #tpCollapseBtn::before,#tpPanel #tpHeader #tpCollapseBtn::after {content:none}
      }
      #tpPanelBody :is(#tpMsgCountBadge,#tpIntCountBadge) {
        min-width:25px !important;box-sizing:border-box;padding:2px 5px !important;
        color:var(--tp-ink);font:600 12px/15px "Segoe UI",Arial,sans-serif !important;
        border:0 !important;border-radius:6px !important;background:#e8f0f5 !important;
      }
      #tpPanelBody :is(#tpMailStatus,#tpMailLoginLink) {font-size:12px !important;text-transform:capitalize}
      #tpPanelBody #tpMailStatus {font-weight:600;white-space:normal}
      #tpPanelBody :is(#tpMailStatus,#tpSMSStatus)::before {
        content:"";display:inline-block;width:8px;height:8px;border-radius:50%;background:currentColor;margin-right:7px;
      }
      #tpPanelBody #tpMailLoginLink {flex:none;text-transform:none;color:var(--tp-blue) !important}
      #tpPanelBody #tpSMSStatus {
        font:650 12px/1.3 "Segoe UI",Arial,sans-serif !important;color:var(--tp-ink) !important;overflow-wrap:anywhere;
      }
      #tpPanelBody #tpSMSStatus {color:#505f75 !important}
      #tpPanelBody #tpSMSStatus[data-state=active] {color:#126957 !important}
      #tpPanelBody #tpSMSStatus[data-state=inactive] {color:#a62635 !important}
      #tpPanelBody #tpSMSOneBtn {
        min-height:24px;margin-left:auto !important;padding:0 1px !important;flex:none;border:0 !important;
        border-radius:5px !important;color:var(--tp-blue);font:600 12px/1.3 "Segoe UI",Arial,sans-serif !important;
      }
      #tpPanelBody button:enabled:hover {background:#e8f3fa !important}
      #tpPanelBody :focus-visible {outline:2px solid #287ca5;outline-offset:1px}
      #tpToast {
        right:9px !important;padding:16px 19px !important;box-sizing:border-box;width:min(355px,100vw - 18px);
        font:15px/1.4 "Segoe UI",Arial,sans-serif !important;text-align:left;overflow-wrap:anywhere;
        background:#113752 !important;box-shadow:0 8px 26px #102f4640 !important;
        border-radius:9px !important;border-left:5px solid #29bbab;color:#eff8ff !important;
      }
      #tpToast::first-line {font-weight:700;color:white}
    ` + callStyles() + profileStyles() + settingsStyles();
    (document.head || document.documentElement).appendChild(style);
    initPanelSettings(panel);
  }
  function pinPanelBottomRight(panel) {
    if (!panel) return;
    panel.style.right = '8px';
    panel.style.bottom = '12px';
    panel.style.left = 'auto';
    panel.style.top = 'auto';
    const callCard = document.getElementById('tpIncomingCallCard');
    if (callCard) callCard.style.bottom = Math.max(16, window.innerHeight - panel.getBoundingClientRect().top + 10) + 'px';
    positionDomToast();
  }

  function setPanelCollapsed(panel, collapsed, persist = true) {
    if (!panel) return;
    const isCollapsed = collapsed === true;
    const body = panel.querySelector('#tpPanelBody');
    const button = panel.querySelector('#tpCollapseBtn');
    const header = panel.querySelector('#tpHeader');

    panel.dataset.collapsed = isCollapsed ? 'true' : 'false';
    const size = document.getElementById('tpPanelSize');
    if (size) size.textContent = isCollapsed ? 'Mini' : 'Kompakt';
    if (body) body.hidden = isCollapsed;
    if (header) header.style.marginBottom = isCollapsed ? '0' : '4px';
    panel.style.minWidth = isCollapsed ? '0' : '170px';
    panel.style.padding = isCollapsed ? '6px 7px' : '8px';

    if (button) {
      button.textContent = isCollapsed ? '+' : '\u2212';
      button.title = isCollapsed ? '\u00c5bn TP Notifikationer' : 'Minimer TP Notifikationer';
      button.setAttribute('aria-label', button.title);
      button.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
    }

    if (persist) {
      try { localStorage.setItem(PANEL_COLLAPSED_KEY, isCollapsed ? 'true' : 'false'); } catch (_) {}
    }
    pinPanelBottomRight(panel);
  }

  function initPanelCollapseControls(panel, closeMenu = () => {}) {
    if (!panel || panel.dataset.tpCollapseReady === 'true') return;
    const button = panel.querySelector('#tpCollapseBtn');
    if (!button) return;
    panel.dataset.tpCollapseReady = 'true';

    let collapsed = false;
    try { collapsed = localStorage.getItem(PANEL_COLLAPSED_KEY) === 'true'; } catch (_) {}
    setPanelCollapsed(panel, collapsed, false);

    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const nextCollapsed = panel.dataset.collapsed !== 'true';
      if (nextCollapsed) closeMenu();
      setPanelCollapsed(panel, nextCollapsed);
    });

    globalThis.addEventListener('storage', event => {
      if (event.key !== PANEL_COLLAPSED_KEY) return;
      if (event.newValue === 'true') closeMenu();
      setPanelCollapsed(panel, event.newValue === 'true', false);
    });
  }

  function injectUI() {
    if (document.getElementById('tpPanel')) return;

    const panel = document.createElement('div');
    panel.id = 'tpPanel';
    panel.style.cssText = [
      'position:fixed', 'right:8px', 'bottom:12px', 'left:auto', 'top:auto',
      'z-index:2147483645', 'background:#fff', 'border:1px solid #d7d7d7',
      'padding:8px', 'border-radius:8px', 'font-size:12px',
      'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
      'box-shadow:0 8px 24px rgba(0,0,0,.15)', 'max-width:240px', 'min-width:170px',
      'line-height:1.25'
    ].join(';');

    panel.innerHTML =
      '<div id="tpHeader" style="display:flex;align-items:center;gap:6px;margin-bottom:4px">' +
        '<div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">TP Notifikationer</div>' +
        '<span id="tpPollingHealth" role="button" aria-label="Drift og notifikationer" style="width:10px;flex:0 0 10px;text-align:center;font-weight:bold">·</span>' +
        '<div style="margin-left:auto;display:flex;align-items:center;gap:6px">' +
          '<button id="tpHandoverBtn" type="button" title="Overlevering" aria-label="Overlevering" aria-haspopup="dialog" aria-expanded="false">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/><path d="m3 6 9 7 9-7"/></svg>' +
          '</button>' +
          '<button id="tpGearBtn" type="button" title="Indstillinger" aria-label="Indstillinger" aria-haspopup="dialog" aria-expanded="false">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.6 2h4.8l.5 2.5 2 .9 2.2-1.3 2.6 4.3-2.1 1.8v3.6l2.1 1.8-2.6 4.3-2.2-1.3-2 .9-.5 2.5H9.6l-.5-2.5-2-.9-2.2 1.3-2.6-4.3 2.1-1.8v-3.6L2.3 8.4l2.6-4.3 2.2 1.3 2-.9z"/><circle cx="12" cy="12" r="3.5"/></svg>' +
            '<span id="tpUpdateBadge" hidden aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M8 13V3m-4.5 4.5L8 3l4.5 4.5"/></svg></span>' +
          '</button>' +
          '<button id="tpCollapseBtn" type="button" title="Minimer TP Notifikationer" aria-label="Minimer TP Notifikationer" aria-expanded="true">&#8722;</button>' +
        '</div>' +
      '</div>' +
      '<div id="tpPanelBody">' +
      '<div id="tpUpdateBar" hidden>' +
        '<span role="status"></span>' +
        '<a id="tpUpdateQuick" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Opdatér ↗</a>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:6px;margin:2px 0;white-space:nowrap">' +
        '<label style="display:flex;align-items:center;gap:6px;min-width:0"><input type="checkbox" id="tpEnableMsg"> <span>Beskeder</span></label>' +
        '<span id="tpMsgCountBadge" style="display:flex;align-items:center;justify-content:center;margin-left:auto;min-width:18px;text-align:center;padding:1px 6px;border-radius:999px;background:#f0f0f0;border:1px solid #e3e3e3;font-size:11px">0</span>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:6px;margin:2px 0 6px;white-space:nowrap">' +
        '<label style="display:flex;align-items:center;gap:6px;min-width:0"><input type="checkbox" id="tpEnableInt"> <span>Interesser</span></label>' +
        '<span id="tpIntCountBadge" style="display:flex;align-items:center;justify-content:center;margin-left:auto;min-width:18px;text-align:center;padding:1px 6px;border-radius:999px;background:#f0f0f0;border:1px solid #e3e3e3;font-size:11px">0</span>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:6px;margin:2px 0 6px;white-space:nowrap">' +
        '<label title="Dine mailnotifikationer" style="display:flex;align-items:center;gap:6px;min-width:0"><input type="checkbox" id="tpEnableMail" aria-describedby="tpMailStatus"> <span>Mail</span></label>' +
        '<span id="tpMailStatus" style="margin-left:auto;font-size:10px;color:#888">…</span>' +
        '<a id="tpMailLoginLink" href="' + TP_MAIL_PUSH.loginUrl + '" target="_blank" rel="noopener noreferrer" style="display:none;font-size:10px;color:#1769aa;text-decoration:underline">Log ind</a>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:6px;margin:0 0 2px">' +
        '<span id="tpSMSStatus" style="font-size:11px;color:#666">SMS: …</span>' +
        '<button id="tpSMSOneBtn" type="button" style="margin-left:auto;padding:4px 8px;font-size:11px;border:1px solid #ccc;border-radius:6px;background:#fff;cursor:pointer;flex:0 0 auto">Aktivér</button>' +
      '</div>' +
      '</div>';

    const styles=document.createElement('style');
    styles.textContent=`
      #tpHeader button{
        display:inline-grid;place-items:center;position:relative;box-sizing:border-box;overflow:visible;
        flex:none;width:26px;height:24px;padding:0;margin:0;border:1px solid #c9d6de;border-radius:5px;
        background:#fff;color:#163f58;cursor:pointer;box-shadow:none;font:17px/1 "Segoe UI",Arial,sans-serif;
      }
      #tpHeader button:hover,#tpGearBtn[aria-expanded=true],#tpHandoverBtn[aria-expanded=true]{background:#e8f3fa}
      #tpHeader button:focus-visible,#tpMenu :focus-visible{outline:2px solid #2886bd;outline-offset:1px}
      #tpHeader button>svg,#tpUpdateBadge svg{width:16px;height:16px;fill:none;stroke:currentColor;
        stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
      #tpUpdateBadge[hidden],#tpMenu [hidden],#tpUpdateBar[hidden],#tpUpdateQuick[hidden]{display:none!important}
      #tpUpdateBar{display:flex;align-items:center;justify-content:space-between;gap:6px;max-width:230px;
        margin:8px 0;padding:6px 7px;border-radius:6px;background:#eaf5fc;color:#12547a;
        text-align:left;font:600 12px/1.35 "Segoe UI",Arial,sans-serif}
      #tpUpdateQuick{padding:5px 8px;flex:none;color:white;background:#12547a;border-radius:5px;
        font:600 12px/1.35 "Segoe UI",Arial,sans-serif;text-decoration:none}
      #tpUpdateQuick:hover{background:#0b4060}
      #tpUpdateQuick:focus-visible{outline:2px solid #2886bd;outline-offset:1px}
      #tpUpdateBadge{position:absolute;top:-8px;right:-5px;display:grid;place-items:center;width:16px;height:16px;
        background:#12639a;color:#fff;box-shadow:0 0 0 1px #fff;border-radius:50%;pointer-events:none}
      #tpUpdateBadge svg{width:13px;height:13px;stroke-width:2.2}
      #tpMenu{
        --ink:#163249;--blue:#12547a;--muted:#52697b;--stroke:#dbe4ea;
        position:fixed;z-index:2147483647;box-sizing:border-box;width:min(410px,100vw - 16px);
        margin:0;padding:0;overflow:auto;overscroll-behavior:contain;color:var(--ink);background:#fff;text-align:left;
        border:1px solid #d5dfe6;border-radius:11px;box-shadow:0 6px 26px #203c5026;overflow-wrap:anywhere;
        font:14px/1.45 "Segoe UI",Arial,sans-serif;
        & *{box-sizing:border-box;font-family:inherit}
        & header,& .tpPrefRow{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
        & header{position:sticky;top:0;z-index:1;justify-content:space-between;font-size:18px;font-weight:700;
          background:white;padding:10px 14px 10px 18px;border-bottom:1px solid var(--stroke)}
        & section{padding:14px 18px;margin:0}
        & section+section{border-top:1px solid var(--stroke)}
        & h3{margin:0;color:var(--ink);font:700 15px/1.4 "Segoe UI",Arial,sans-serif}
        & p,& small{display:block;color:var(--muted);margin:0;font:13px/1.45 "Segoe UI",Arial,sans-serif}
        & a,& summary{cursor:pointer;color:var(--blue);text-decoration:none;font-size:13px;font-weight:600}
        & a:hover,& summary:hover{text-decoration:underline}
        & button,& #tpInstallUpdate,& input[type=password]{float:none;max-width:100%;width:auto;height:auto;
          margin:0;min-height:34px;padding:5px 10px;display:inline-flex;align-items:center;justify-content:center;
          border-radius:6px;border:1px solid #c9d6de;background:white;box-shadow:none;white-space:normal;
          cursor:pointer;color:var(--blue);font:550 14px/1.4 "Segoe UI",Arial,sans-serif}
        & button:hover:not(:disabled){background:#e8f3fa}
        & button:disabled{opacity:.6;cursor:default}
        & #tpMenuClose{font-size:20px;line-height:1;min-height:30px;width:30px;border:0;padding:0;color:var(--muted)}
        & #tpInstallUpdate,& #tpSaveUserKeyMenu{color:white;background:var(--blue);border-color:var(--blue);text-decoration:none}
        & #tpInstallUpdate:hover,& #tpSaveUserKeyMenu:hover{background:#0b4060}
        & #tpInstallUpdate{margin-top:9px}
        & #tpUserKeyForm{display:flex;flex:1 1 100%;min-width:0;max-width:100%;gap:8px;margin:0}
        & input[type=password]{min-width:0;flex:1;cursor:text}
        & input[type=checkbox]{margin:0;accent-color:var(--blue);width:15px;height:15px}
        & .tpPrefSpace{justify-content:space-between}
        & .tpPrefActions{margin-top:9px}
        & .tpPrefLabel{font-size:13px;gap:4px 7px;cursor:pointer;margin-top:8px}
        & details{margin-top:9px}
        & details p{margin-top:6px}
        & #tpUpdateSection{background:#f6f9fb}
        & #tpUpdateSection[data-action=true]{background:#eaf5fc}
        & #tpUpdateSection[data-state=current] #tpUpdateStatus{color:#176247}
        & #tpUpdateSection[data-state=error] #tpUpdateStatus{color:#943b17}
        & #tpUpdateStatus{font-size:15px;color:var(--blue);font-weight:700;line-height:1.35}
        & #tpCheckUpdate{flex:none}
        & #tpWeeklyStatus[data-state=current],& #tpWeeklyStatus[data-state=published]{color:#176247}
        & .tpPrefWeek p{margin-top:4px}
        @media(max-width:375px){& section{padding:12px}& header{padding:8px 10px 8px 12px}}
      }`;
    document.head.append(styles);
    document.body.appendChild(panel);
    const handover=createHandoverDependencies();
    const envelope=panel.querySelector('#tpHandoverBtn');
    initHandoverPanel(envelope, {
      badge:initHandoverBadge(envelope,handover),
      ...handover,searchWorkers:searchHandoverWorkers,sender:createHandoverSender(handover.store,{mode:'queue-only'})
    });
    initIPnordicSetupGuide(panel);
    const gearButton = panel.querySelector('#tpGearBtn');
    const updateBar=panel.querySelector('#tpUpdateBar');
    const quickUpdate=updateBar.querySelector('#tpUpdateQuick');
    quickUpdate.href=SCRIPT_RAW_URL;
    let menu = null;
    let cleanupMenuListeners = () => {};
    let updateState={state:'idle',version:TP_VERSION,latest:''};
    const updater=createUpdateNotice(paintUpdate);
    function paintUpdate(info) {
      updateState=info;
      const {state,version,latest}=info;
      const reload=state==='reload', available=state==='available'||(!!latest && ['checking','error'].includes(state));
      const badge=gearButton.querySelector('#tpUpdateBadge');
      badge.hidden=!available && !reload;
      updateBar.hidden=badge.hidden;
      quickUpdate.hidden=!available;
      updateBar.querySelector('span').textContent=reload?'Gem dit arbejde, og genindlæs fanen for at bruge '+latest+'.':
        available?'Ny version '+latest:'';
      gearButton.title=reload?'Indstillinger · Genindlæs for at bruge '+latest:
        available?'Indstillinger · Ny opdatering '+latest:'Indstillinger';
      gearButton.setAttribute('aria-label',gearButton.title);
      if (!menu) return;
      const section=menu.querySelector('#tpUpdateSection');
      section.dataset.state=state;
      section.dataset.action=String(!badge.hidden);
      const status=menu.querySelector('#tpUpdateStatus');
      status.textContent={
        idle:'Opdateringer',checking:'Søger efter opdateringer …',current:'Du har nyeste version',
        ahead:'Denne fane er foran udgivelsen',available:'Ny version '+latest,
        reload:'Version '+latest+' er klar',error:'Kunne ikke tjekke for opdateringer'
      }[state];
      const hint=menu.querySelector('#tpUpdateHint');
      hint.textContent=reload?'Gem dine rettelser, og genindlæs fanen.':
        available?((state==='error'?'Senest fundet '+latest+'. ':'')+'Bekræft i Tampermonkey. Gem dine rettelser, og genindlæs fanen.'):'';
      hint.hidden=!hint.textContent;
      menu.querySelector('#tpInstallUpdate').hidden=!available;
      menu.querySelector('#tpCheckUpdate').disabled=state==='checking';
      menu.querySelector('#tpActiveVersion').textContent='Denne fane · '+version;
    }

    function closeUserKeyEditor() {
      const form = menu.querySelector('#tpUserKeyForm');
      if (form) {
        form.querySelector('#tpUserKeyMenu').value = '';
        form.remove();
      }
      const edit = menu.querySelector('#tpEditUserKeyMenu');
      edit.textContent = getUserKey() ? 'Skift USER-token' : 'Angiv USER-token';
      edit.hidden = false;
    }

    function editUserKey() {
      // An unowned password input lets browsers pair a Temponizer search field with a login.
      // Mount a dedicated form only on an explicit token change. Never populate a saved key.
      const edit = menu.querySelector('#tpEditUserKeyMenu');
      if (edit.hidden) return;
      const form = document.createElement('form');
      form.id = 'tpUserKeyForm';
      form.autocomplete = 'off';
      form.innerHTML =
        '<input id="tpUserKeyMenu" type="password" autocomplete="new-password" aria-label="Ny USER-token" placeholder="Ny USER-token">' +
        '<button id="tpSaveUserKeyMenu" type="button">Gem</button>';
      const input = form.querySelector('#tpUserKeyMenu');
      function saveUserKey() {
        const value = String(input.value || '').trim();
        input.value = '';
        if (!value) {
          showToast('Ingen ny USER-token angivet. Gemt token er uændret.');
          return;
        }
        try {
          GM_setValue('tpUserKey', value);
          if (getUserKey() !== value) throw new Error('Token storage unconfirmed');
          paintSharedMailStatus();
          paintPollingHealth();
          closeUserKeyEditor();
          edit.focus();
          showToast('USER-token gemt.');
        } catch (_) { showToast('Kunne ikke gemme USER-token. Kontrollér lagring og prøv igen.'); }
      }
      form.addEventListener('submit', event => event.preventDefault());
      form.querySelector('#tpSaveUserKeyMenu').addEventListener('click', saveUserKey);
      input.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        saveUserKey();
      });
      edit.hidden = true;
      edit.before(form);
      positionMenu(menu);
      input.focus();
    }

    function buildMenu() {
      if (menu) return menu;
      menu = document.createElement('div');
      menu.id = 'tpMenu';
      menu.style.display='none';
      menu.setAttribute('role','dialog');
      menu.setAttribute('aria-labelledby','tpMenuTitle');
      gearButton.setAttribute('aria-controls',menu.id);
      menu.innerHTML=`
        <header><span id="tpMenuTitle">Indstillinger</span><button type="button" id="tpMenuClose" aria-label="Luk indstillinger">×</button></header>
        <section id="tpUpdateSection">
          <div class="tpPrefRow tpPrefSpace">
            <div role="status"><div id="tpUpdateStatus"></div><small id="tpActiveVersion"></small></div>
            <button type="button" id="tpCheckUpdate" aria-label="Tjek for opdateringer">Tjek nu</button>
          </div>
          <div class="tpPrefRow">
            <a id="tpInstallUpdate" class="tpPrefActions" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" hidden>Opdatér i Tampermonkey ↗</a>
          </div>
          <p class="tpPrefActions" id="tpUpdateHint" hidden></p>
          <details>
            <summary>Automatiske opdateringer</summary>
            <p>Åbn Tampermonkey → Kontrolpanel → Indstillinger. Vælg et interval for opdateringstjek, og kontrollér <strong>Automatisk installation</strong> under scriptopdateringer. Indstillingen kan gælde flere scripts.</p>
            <p>Gem dit arbejde, før du genindlæser en åben Temponizer-fane.</p>
          </details>
        </section>
        <section>
          <div class="tpPrefRow tpPrefSpace">
            <h3>Pushover</h3><a href="https://pushover.net/" target="_blank" rel="noopener noreferrer">Guide ↗</a>
          </div>
          <div class="tpPrefRow tpPrefActions">
            <button id="tpEditUserKeyMenu" type="button">Angiv USER-token</button>
            <button id="tpTestPushover" type="button">Test Pushover</button>
          </div>
        </section>
        <section>
          <div class="tpPrefRow tpPrefSpace"><h3>Diagnose</h3><small id="tpDiagStatus" role="status"></small></div>
          <label class="tpPrefRow tpPrefLabel"><input id="tpDiagDetail" type="checkbox">Detaljeret log i 15 minutter</label>
          <div class="tpPrefRow tpPrefActions">
            <button id="tpDiagShow" type="button">Se log</button>
            <button id="tpEventJournalShow" type="button">Hændelser (7 dage)</button>
            <button id="tpDiagDownload" type="button">Hent rapport</button>
          </div>
          <div class="tpPrefRow tpPrefActions">
            <button id="tpDiagSharing" type="button">Privat deling</button><small id="tpDiagSharingStatus"></small>
          </div>
        </section>
        <section class="tpPrefWeek">
          <div class="tpPrefRow tpPrefSpace"><h3>Ugerapport</h3><small id="tpWeeklyStatus"></small></div>
          <p>Vagter og annulleringsnotater gemmes automatisk i Vikarkonsulenternes SharePoint.</p>
        </section>`;
      menu.querySelector('#tpInstallUpdate').href=SCRIPT_RAW_URL;
      menu.querySelector('#tpCheckUpdate').addEventListener('click',()=>{void updater.check();});
      menu.querySelector('#tpMenuClose').addEventListener('click',()=>{closeMenu();gearButton.focus();});
      paintUpdate(updateState);

      document.body.appendChild(menu);
      showWeeklyStatus(weeklyStatus);
      menu.querySelector('#tpDiagDetail').addEventListener('change', event => diagnostics.detail(event.target.checked));
      menu.querySelector('#tpDiagShow').addEventListener('click', () => { toggleMenu(false); diagnostics.show(); });
      menu.querySelector('#tpEventJournalShow').addEventListener('click', () => {toggleMenu(false);void eventJournal.show();});
      menu.querySelector('#tpDiagDownload').addEventListener('click', () => diagnostics.download());
      menu.querySelector('#tpDiagSharing').addEventListener('click', () => {toggleMenu(false);diagnosticSharing.show();});
      diagnostics.paint();
      diagnosticSharing.paint();
      menu.querySelector('#tpEditUserKeyMenu').addEventListener('click', editUserKey);
      menu.querySelector('#tpTestPushover').addEventListener('click', () => {
        tpTestPushoverBoth();
        toggleMenu(false);
      });
      return menu;
    }

    function positionMenu(element) {
      const panelRect=panel.getBoundingClientRect();
      const bottom=Math.max(8,Math.min(window.innerHeight-80,window.innerHeight-panelRect.top+10));
      element.style.bottom=bottom+'px';
      element.style.right=Math.max(8,window.innerWidth-panelRect.right)+'px';
      element.style.maxHeight=Math.max(72,window.innerHeight-bottom-8)+'px';
    }

    function closeMenu() {
      if (!menu) return;
      menu.style.display = 'none';
      gearButton.setAttribute('aria-expanded','false');
      menu.querySelector('details').open=false;
      closeUserKeyEditor();
      cleanupMenuListeners();
      cleanupMenuListeners = () => {};
    }

    function toggleMenu(show) {
      if (show === false || menu?.style.display === 'block') return closeMenu();
      const element = buildMenu();
      updater.sync();
      gearButton.setAttribute('aria-expanded','true');
      element.style.display = 'block';
      element.scrollTop=0;
      closeUserKeyEditor();
      positionMenu(element);
      element.querySelector('#tpMenuClose').focus({preventScroll:true});
      diagnostics.paint();
      diagnosticSharing.paint();
      const outside = event => {
        if (element.style.display !== 'block') return closeMenu();
        if (element.contains(event.target) || gearButton.contains(event.target)) return;
        closeMenu();
      };
      const escape = event => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        closeMenu();
        gearButton.focus();
      };
      cleanupMenuListeners = () => {
        document.removeEventListener('mousedown', outside, true);
        document.removeEventListener('keydown', escape, true);
      };
      document.addEventListener('mousedown', outside, true);
      document.addEventListener('keydown', escape, true);
    }

    gearButton.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      toggleMenu();
    });

    initPanelCollapseControls(panel, () => toggleMenu(false));
    window.addEventListener('resize', () => {
      pinPanelBottomRight(panel);
      if (menu?.style.display === 'block') positionMenu(menu);
    });
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => {
      pinPanelBottomRight(panel);
      if (menu?.style.display === 'block') positionMenu(menu);
    }).observe(panel);

    const messageCheckbox = panel.querySelector('#tpEnableMsg');
    const interestCheckbox = panel.querySelector('#tpEnableInt');
    messageCheckbox.checked = localStorage.getItem('tpPushEnableMsg') === 'true';
    interestCheckbox.checked = localStorage.getItem('tpPushEnableInt') === 'true';
    messageCheckbox.addEventListener('change', () => {
      localStorage.setItem('tpPushEnableMsg', messageCheckbox.checked ? 'true' : 'false');
      paintPollingHealth();
    });
    interestCheckbox.addEventListener('change', () => {
      localStorage.setItem('tpPushEnableInt', interestCheckbox.checked ? 'true' : 'false');
      paintPollingHealth();
    });

    initMailPushControls(panel);
    pinPanelBottomRight(panel);
    initSMSControls(panel);

    const messageState = loadJson(ST_MSG_KEY, getDefaultMessageState());
    const interestState = loadJson(ST_INT_KEY, getDefaultInterestState());
    setBadge(panel.querySelector('#tpMsgCountBadge'), messageBadgeTotal(messageState));
    setBadge(panel.querySelector('#tpIntCountBadge'), interestState.total);
    paintPollingHealth();
    const health = panel.querySelector('#tpPollingHealth');
    health.tabIndex = 0;
    health.setAttribute('role', 'button');
    health.style.cursor = 'pointer';
    health.addEventListener('click', showNotificationDeliveryStatus);
    health.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        showNotificationDeliveryStatus();
      }
    });
    setInterval(paintPollingHealth, 30000);
    updater.start();
    initPanelAppearance(panel);
  }
  function hasDisplayBlock(element) {
    if (!element) return false;
    const style = (element.getAttribute('style') || '').replace(/\s+/g, '').toLowerCase();
    if (style.includes('display:none')) return false;
    if (style.includes('display:block')) return true;
    return false;
  }

  function smsPhone(text) {
    const candidates = normalizeText(text).match(/\+?\d(?:[ .()-]*\d){5,}/g) || [];
    return candidates.length === 1 ? normalizePhoneNumber(candidates[0]) : '';
  }

  function parseSmsStatusFromDoc(doc, inFrame = false) {
    const unknown = {state:'unknown',phone:''};
    const account = annualAccountIdentity(doc);
    if (!account || doc.querySelector('#login-form, #password')) return unknown;
    const active = doc.querySelectorAll('#sms_notifikation_aktiv');
    const inactive = doc.querySelectorAll('#sms_notifikation_ikke_aktiv');
    if (active.length !== 1 || inactive.length !== 1) return unknown;
    const on = active[0], off = inactive[0];

    // Detached HTML has no computed layout. In the private frame Temponizer
    // starts on a different tab. Expand only the verified SMS pane there.
    if (doc.querySelector('#settings-container, #sms-notifications, #sms_notificationsform')) {
      const pane = doc.getElementById('sms-notifications');
      const form = pane?.querySelector('form#sms_notificationsform');
      if (doc.querySelectorAll('#settings-container').length !== 1 ||
          doc.querySelectorAll('#sms-notifications').length !== 1 ||
          doc.querySelectorAll('#sms_notificationsform').length !== 1 ||
          !pane?.closest('#settings-container') || !form?.contains(on) || !form.contains(off)) return unknown;
      if (inFrame) pane.classList.remove('tn-d-none');
    }
    const hidden = node => node.style.display === 'none' &&
      (!inFrame || doc.defaultView.getComputedStyle(node).display === 'none');
    for (const warning of doc.querySelectorAll('[id^="sms_notifikation_kan_ikke_aktiveres_"]')) {
      if (!hidden(warning)) return unknown;
    }
    const phone = smsPhone(on.textContent);
    if (!phone || phone !== smsPhone(off.textContent)) return unknown;
    const onHidden = hidden(on), offHidden = hidden(off);
    if (inFrame && onHidden && offHidden) {
      // Neither row during a native transition. Allow readback, never a click.
      return {state:'unknown', phone, account};
    }
    const shown = offHidden ? on : off;
    if (onHidden === offHidden || shown.style.display !== 'block' ||
        annualSourceHidden(shown) || (inFrame && smsPhone(shown.innerText) !== phone)) return unknown;
    return {state:shown === on ? 'active' : 'inactive', phone, account};
  }

  function parseSmsStatusFromHTML(html) {
    return parseSmsStatusFromDoc(parseHtml(html));
  }

  async function fetchSmsStatusHTML(timeoutMs = FETCH_TIMEOUT_MS) {
    const url = SMS_SETTINGS_URL + '&t=' + Date.now();
    const response = await gmRequest({url, timeout:timeoutMs, headers:{'Cache-Control':'no-cache',Pragma:'no-cache'}});
    if (response.status !== 200 || response.redirected || response.finalUrl !== url ||
        /^content-range:/im.test(response.responseHeaders || '')) throw new Error('TP_SMS_UNCONFIRMED');
    return response.responseText;
  }

  async function getSmsStatus(timeoutMs = FETCH_TIMEOUT_MS) {
    try {
      const status = parseSmsStatusFromHTML(await fetchSmsStatusHTML(timeoutMs));
      return status.account && status.account === annualAccountIdentity() ? status : {state:'unknown'};
    } catch (_) {
      return { state: 'unknown' };
    }
  }

  function hardenSmsIframe(iframe) {
    try {
      const frameWindow = iframe.contentWindow;
      const frameDocument = iframe.contentDocument;
      if (!frameWindow || !frameDocument) return;
      frameWindow.open = () => null;
      frameDocument.addEventListener('click', event => {
        const link = event.target.closest?.('a');
        if (!link) return;
        event.preventDefault();
        event.stopPropagation();
        return false;
      }, true);
    } catch (_) {}
  }

  function loadSmsFrame(iframe, url, timeoutMs = FETCH_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      let timer;
      const cleanup = () => {
        clearTimeout(timer);
        iframe.removeEventListener('load', loaded);
        iframe.removeEventListener('error', failed);
      };
      const failed = () => {
        cleanup();
        iframe.remove();
        reject(new Error('SMS-indstillingerne kunne ikke indlæses. Prøv igen.'));
      };
      const loaded = () => {
        cleanup();
        hardenSmsIframe(iframe);
        resolve(iframe);
      };
      iframe.addEventListener('load', loaded, { once: true });
      iframe.addEventListener('error', failed, { once: true });
      timer = setTimeout(failed, timeoutMs);
      iframe.src = url;
    });
  }

  async function ensureSmsFrameLoaded(timeoutMs = FETCH_TIMEOUT_MS) {
    let iframe = document.getElementById('tpSmsFrame');
    if (!iframe) {
      iframe = document.createElement('iframe');
      iframe.id = 'tpSmsFrame';
      Object.assign(iframe.style, {
        position: 'fixed',
        left: '-10000px',
        top: '-10000px',
        width: '1px',
        height: '1px',
        opacity: '0',
        pointerEvents: 'none',
        border: '0'
      });
      document.body.appendChild(iframe);
    }
    // A previous frame can belong to a different account, number or choice.
    await loadSmsFrame(iframe, SMS_SETTINGS_URL + '&ts=' + Date.now(), timeoutMs);
    return iframe;
  }

  function getIframeStatus(iframe) {
    try {
      const doc = iframe.contentDocument;
      const url = new URL(doc.URL);
      if (url.origin !== ORIGIN || url.pathname !== '/index.php' || url.searchParams.get('page') !== 'showmy_settings' ||
          url.searchParams.getAll('page').length !== 1) return {state:'unknown'};
      return parseSmsStatusFromDoc(doc, true);
    } catch (_) {
      return { state: 'unknown' };
    }
  }

  function invokeIframeAction(iframe, wantOn) {
    const frameWindow = iframe.contentWindow;
    if (wantOn && typeof frameWindow.activate_cell_sms_notifikationer === 'function') {
      frameWindow.activate_cell_sms_notifikationer();
      return true;
    }
    if (!wantOn && typeof frameWindow.deactivate_cell_sms_notifikationer === 'function') {
      frameWindow.deactivate_cell_sms_notifikationer();
      return true;
    }
    // A blocked link click is not a supported native action. Keep navigation hardened.
    return false;
  }

  function sameSmsAccount(expected, status) {
    return !!expected?.account && expected.account === annualAccountIdentity() &&
      status?.account === expected.account && !!expected.phone && expected.phone === status.phone;
  }

  async function toggleSmsInIframe(wantOn, timeoutMs = 30000, pollMs = 500, expected = sms._last) {
    const deadline = now() + timeoutMs;
    const remaining = () => {
      const time = deadline - now();
      if (time <= 0) throw new Error('SMS-kontrollen tog for lang tid. Kontrollér status før nyt forsøg.');
      return time;
    };
    const iframe = await ensureSmsFrameLoaded(Math.min(FETCH_TIMEOUT_MS, remaining()));
    remaining();
    const initialStatus = getIframeStatus(iframe);
    if (!sameSmsAccount(expected, initialStatus) || initialStatus.state !== expected.state ||
        initialStatus.state !== (wantOn ? 'inactive' : 'active')) return {state:'unknown'};
    if (!invokeIframeAction(iframe, wantOn)) {
      throw new Error('Kan ikke udløse aktivering/deaktivering i iframe.');
    }
    const maybeReloaded = new Promise(resolve => {
      const finish = () => {
        iframe.removeEventListener('load', finish);
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, Math.min(1200, remaining()));
      iframe.addEventListener('load', finish, { once: true });
    });
    await maybeReloaded;
    const pollDeadline = Math.min(now() + 15000, deadline - 1200);
    while (now() < pollDeadline) {
      const status = getIframeStatus(iframe);
      if (!sameSmsAccount(expected, status)) return {state:'unknown'};
      if (status.state === 'unknown') return status;
      if (wantOn && status.state === 'active') return status;
      if (!wantOn && status.state === 'inactive') return status;
      await sleep(Math.min(pollMs, Math.max(1, pollDeadline - now())));
    }
    await loadSmsFrame(iframe, SMS_SETTINGS_URL + '&ts=' + Date.now(), Math.min(FETCH_TIMEOUT_MS, remaining()));
    return getIframeStatus(iframe);
  }

  const sms = {
    _busy: false,
    _last: null,
    async refresh(callback) {
      const status = await getSmsStatus();
      this._last = status;
      if (callback) callback(status);
    },
    async setEnabled(wantOn, uiBusy, callback, timeoutMs = 30000) {
      if (this._busy) return;
      const deadline = now() + timeoutMs;
      this._busy = true;
      if (uiBusy) uiBusy(true, wantOn ? 'aktiverer…' : 'deaktiverer…');
      try {
        const expected = this._last;
        let result;
        try {
          result = await toggleSmsInIframe(wantOn, Math.max(1, deadline - now()), 500, expected);
        } catch (_) {
          // A native handler may have run before an error. Read back once, never repeat it.
        }
        const remaining = deadline - now();
        const current = remaining > 0 && (!result || sameSmsAccount(expected,result))
          ? await getSmsStatus(Math.min(FETCH_TIMEOUT_MS, remaining)) : null;
        const confirmed = now() < deadline && sameSmsAccount(expected, current) &&
          current.state === (wantOn ? 'active' : 'inactive');
        this._last = confirmed ? current : {state:'unknown'};
        if (callback) callback(this._last);
      } finally {
        this._busy = false;
        if (uiBusy) uiBusy(false);
      }
    }
  };

  function initSMSControls(root) {
    const label = root.querySelector('#tpSMSStatus');
    const button = root.querySelector('#tpSMSOneBtn');
    const retryDelays = [1500, 5000];
    let retries = 0, retryTimer, nextReadAt = 0;
    label.setAttribute('role','status');

    function known() {
      return sms._last?.state === 'active' || sms._last?.state === 'inactive';
    }
    function setBusy(on, text) {
      // Keep the last action visible but never infer a choice from a failed read.
      button.disabled = on || !known();
      button.style.opacity = button.disabled ? .6 : 1;
      if (on) {
        label.dataset.state = 'checking';
        label.removeAttribute('title');
        label.textContent = text;
      }
    }
    function paint(status) {
      clearTimeout(retryTimer);
      label.dataset.state = status.state;
      if (known()) {
        retries = 0;
        label.title = [status.phone, 'Sidst kontrolleret kl. ' + new Date().toLocaleTimeString('da-DK')].filter(Boolean).join(' · ');
        button.textContent = status.state === 'active' ? 'Deaktiver' : 'Aktivér';
        label.textContent = status.state === 'active' ? 'SMS · Aktiv' : 'SMS · Ikke aktiv';
        return;
      }
      label.textContent = 'SMS · Afventer';
      label.title = 'Status kunne ikke hentes. Se SMS-notifikationer i dine indstillinger i Temponizer.';
      const delay = retryDelays[retries++];
      nextReadAt = performance.now() + (delay ?? 30000);
      if (delay) retryTimer = setTimeout(readStatus, delay);
    }
    async function readStatus() {
      if (!button.isConnected || sms._busy || known() || label.dataset.state === 'checking') return;
      clearTimeout(retryTimer);
      const wait = nextReadAt - performance.now();
      if (wait > 0) {
        retryTimer = setTimeout(readStatus, Math.ceil(wait));
        return;
      }
      setBusy(true, 'Henter SMS…');
      try { await sms.refresh(paint); }
      finally { setBusy(false); }
    }
    // Only re-read an unresolved setting. No automatic path calls setEnabled.
    window.addEventListener('online',readStatus);
    document.addEventListener('visibilitychange',()=>{ if (!document.hidden) void readStatus(); });
    root.querySelector('#tpCollapseBtn')?.addEventListener('click',()=> {
      if (button.getClientRects().length) void readStatus();
    });
    button.addEventListener('click', async () => {
      if (button.disabled || sms._busy || !known()) return;
      await sms.setEnabled(sms._last.state !== 'active', setBusy, paint);
    });
    void readStatus();
  }

  function migrateUserKeyToGM() {
    try {
      const gmValue = String(GM_getValue('tpUserKey') || '').trim();
      if (gmValue) return;
      const localValue = String(localStorage.getItem('tpUserKey') || '').trim();
      if (localValue) {
        GM_setValue('tpUserKey', localValue);
        // Keep the legacy copy if the manager did not persist the key.
        if (getUserKey() === localValue && localStorage.getItem('tpUserKey')?.trim() === localValue) {
          localStorage.removeItem('tpUserKey');
        }
      }
    } catch (_) {}
  }

  function tpTestPushoverBoth() {
    const active = document.getElementById('tpPushoverTestReport');
    if (active) {
      if (!active.open) active.showModal();
      return;
    }
    const recipient = pushRecipientId();
    if (!recipient) {
      showToast('Indsæt din USER-token i indstillingerne før test.');
      return;
    }
    const time = new Date().toLocaleTimeString();
    const report = openPushoverTestReport();
    async function test(channel, message, title) {
      let result;
      try {
        if (recipient !== pushRecipientId() || hasNewerLeader()) {
          result = {status:'stopped'};
        } else {
          result = await sendPushover(message, title);
        }
      } catch (_) {
        result = {status:'unknown'};
      }
      report(channel, result);
    }
    void test('msg', 'Besked-kanal OK - ' + time, '[TEST] Temponizer besked');
    setTimeout(() => void test('int', 'Interesse-kanal OK - ' + time, '[TEST] Temponizer interesse'), 800);
  }

  function openPushoverTestReport() {
    const dialog = document.createElement('dialog');
    dialog.id = 'tpPushoverTestReport';
    dialog.setAttribute('aria-labelledby','tpPushoverTestTitle');
    dialog.setAttribute('aria-busy','true');
    dialog.innerHTML = `
      <style>
        #tpPushoverTestReport {
          position:fixed;inset:auto 8px 190px auto;margin:0;padding:0;box-sizing:border-box;
          width:min(430px,100vw - 16px);max-width:calc(100vw - 16px);max-height:calc(100vh - 200px);
          overflow:auto;overscroll-behavior:contain;background:white;color:#163249;
          border:1px solid #b5cddc;border-radius:11px;box-shadow:0 12px 40px #102f4640;
          font:15px/1.45 "Segoe UI",Arial,sans-serif;text-align:left;overflow-wrap:anywhere;
          &::backdrop{background:#13334a26}
          & :is(header,section,footer){display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
          & header{background:#113752;color:white;font-size:17px;font-weight:650;padding:11px 18px}
          & header svg,& footer svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
          & #tpPushoverTestTitle{margin-right:auto}
          & section{margin:0 20px;padding:15px 0;font-weight:600}
          & section+section{border-top:1px solid #d8e3ea}
          & [data-channel]{font-size:14px;color:#52697b}
          & [data-channel]::before{content:'';display:inline-block;width:8px;height:8px;background:currentColor;border-radius:50%;margin:0 7px 1px 0}
          & [data-state=sent]{color:#126957}
          & [data-state=unknown]{color:#8e5500}
          & :is([data-state=blocked],[data-state=retry],[data-state=waiting],[data-state=stopped]){color:#972836}
          & p{padding:13px 15px;margin:0 20px 18px;background:#fff6e3;color:#805000;border-radius:7px;font-size:14px}
          & p strong{display:block;font-size:15px;margin-bottom:3px}
          & footer{padding:13px 20px;background:#f3f7fa;border-top:1px solid #d8e3ea}
          & button{display:inline-flex;align-items:center;gap:6px;color:#12547a;background:white;border:1px solid #bfd0dd;
            border-radius:6px;min-height:36px;padding:7px 12px;font:600 14px/1.35 "Segoe UI",Arial,sans-serif;cursor:pointer}
          & header button{color:white;background:none;border:0;padding:0 6px;font-size:22px;min-height:30px}
          & [data-drift]{color:white;background:#12547a;border-color:#12547a}
          & footer button:hover{filter:brightness(.93)}
          & button:focus-visible{outline:2px solid #287ca5;outline-offset:1px}
          & header button:focus-visible{outline-color:white}
        }
        @media(max-height:570px){#tpPushoverTestReport{bottom:8px;max-height:calc(100vh - 16px)}}
      </style>
      <header><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 10a7 7 0 0 1 14 0c0 5 2 6 2 7H3c0-1 2-2 2-7m5 10q2 3 4 0"/></svg>
        <span id="tpPushoverTestTitle">Test af Pushover</span><button type="button" aria-label="Luk testvindue" data-close>×</button></header>
      <div aria-live="polite">
        <section>Beskeder <span data-channel="msg">Afventer</span></section>
        <section>Interesser <span data-channel="int">Afventer</span></section>
      </div>
      <p><strong>Kontrollér telefonen</strong>Accepteret betyder, at Pushover tog imod testen. Kun på telefonen kan du se, om den blev vist.</p>
      <footer><button type="button" data-close>Luk</button><button type="button" data-drift>Åbn drift</button></footer>`;
    dialog.querySelector('[data-drift]').prepend(settingsIcon('pulse'));
    for (const button of dialog.querySelectorAll('[data-close]')) button.onclick = () => dialog.close();
    dialog.querySelector('[data-drift]').onclick = () => {
      dialog.close();
      showNotificationDeliveryStatus();
    };
    // Keep an unfinished test available on reopen without scheduling more sends.
    let remaining = 2;
    function cleanUp() { if (!remaining && !dialog.open) dialog.remove(); }
    dialog.addEventListener('close',cleanUp);
    document.body.append(dialog);
    dialog.showModal();
    return (channel, result) => {
      const field = dialog.querySelector('[data-channel="' + channel + '"]');
      const state = result?.status || 'unknown';
      field.dataset.state = state;
      const refused = state === 'retry' || (state === 'blocked' && result.reason?.startsWith('Pushover afviste'));
      field.textContent = state === 'sent' ? 'Accepteret' : refused ? 'Afvist'
        : state === 'stopped' ? 'Stoppet' : ['waiting','blocked'].includes(state) ? 'Ikke sendt' : 'Uafklaret';
      if (state === 'stopped') {
        dialog.querySelector('p').textContent = 'Testen blev stoppet. Kontrollér Pushover-modtageren og den aktive version før en ny test.';
      }
      if (--remaining === 0) dialog.setAttribute('aria-busy','false');
      cleanUp();
    };
  }

  function injectWorkerHoverStyles() {
    if (document.getElementById('tpWorkerHoverStyles')) return;
    const style = document.createElement('style');
    style.id = 'tpWorkerHoverStyles';
    style.textContent = `
      tr[id^="row_"] img[src*="/vikarimages/"] {
        cursor: help !important;
      }
      .tp-worker-hover-trigger:focus-visible {
        outline: 2px solid #287ca5;
        outline-offset: 2px;
      }
      .tp-worker-hover-popover {
        position: fixed;
        z-index: 10030;
        display: none;
        width: 300px;
        box-sizing: border-box;
        max-width: calc(100vw - 10px);
        max-height: calc(100vh - 10px);
        overflow: auto;
        border: 1px solid #aeb2b4;
        border-radius: 2px;
        background: #ffffff;
        color: #333333;
        box-shadow: 0 5px 13px rgba(30, 35, 38, 0.20);
        font: 11px/1.25 sans-serif, Verdana, Arial, Helvetica, sans-serif;
        letter-spacing: 0;
      }
      .tp-worker-hover-popover[data-open="true"] {
        display: block;
      }
      .tp-worker-hover-head {
        display: flex;
        min-height: 28px;
        align-items: center;
        gap: 6px;
        padding: 4px 7px;
        border-bottom: 1px solid #c9ccce;
        background: #e9eaea;
      }
      .tp-worker-hover-name {
        min-width: 0;
        overflow: hidden;
        font-weight: 600;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .tp-worker-hover-period {
        margin-left: auto;
        color: #6a6a6a;
        white-space: nowrap;
      }
      .tp-worker-hover-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto 12px;
        min-height: 27px;
        align-items: center;
        gap: 6px;
        padding: 3px 7px;
        border-bottom: 1px solid #d8dadb;
        background: #ffffff;
        color: #333333 !important;
        text-decoration: none !important;
      }
      .tp-worker-hover-row:hover,
      .tp-worker-hover-row:focus-visible {
        background: #edf3f5;
      }
      .tp-worker-hover-label,
      .tp-worker-hover-value {
        display: flex;
        min-width: 0;
        align-items: center;
        gap: 5px;
      }
      .tp-worker-hover-label { overflow-wrap: anywhere; }
      .tp-worker-hover-value {
        justify-content: flex-end;
        color: #555b5e;
        white-space: nowrap;
      }
      .tp-worker-hover-value strong {
        font-weight: 600;
      }
      .tp-worker-hover-detail {
        color: #777c7e;
        font-size: 10px;
      }
      .tp-worker-hover-row-completed {
        grid-template-columns: minmax(0, 1fr) auto 12px;
        min-height: 36px;
      }
      .tp-worker-hover-counts {
        display: flex;
        align-items: stretch;
        color: #555b5e;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .tp-worker-hover-count {
        display: flex;
        min-width: 42px;
        flex-direction: column;
        align-items: flex-end;
        justify-content: center;
        line-height: 1.05;
      }
      .tp-worker-hover-count + .tp-worker-hover-count {
        min-width: 49px;
        margin-left: 7px;
        padding-left: 7px;
        border-left: 1px solid #d8dadb;
      }
      .tp-worker-hover-count strong {
        font-weight: 600;
      }
      .tp-worker-hover-count small {
        margin-top: 2px;
        color: #777c7e;
        font-size: 9px;
      }
      .tp-worker-hover-arrow {
        color: #888d90;
        font-size: 14px;
        text-align: right;
      }
      .tp-worker-hover-row[data-worker-completion] {
        min-height: 31px;
        color: #25303b !important;
        font-size: 12px;
        font-weight: 700;
      }
      .tp-worker-hover-row[data-worker-completion] .tp-worker-hover-value {
        color: inherit;
        font-variant-numeric: tabular-nums;
      }
      .tp-worker-hover-row[data-worker-completion] strong {
        font-size: 13px;
        font-weight: 700;
      }
      .tp-worker-hover-pair {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      }
      .tp-worker-hover-pair .tp-worker-hover-row:first-child {
        border-right: 1px solid #d8dadb;
      }
      .tp-worker-hover-loading,
      .tp-worker-hover-error {
        padding: 11px 8px;
        color: #666666;
      }
      .tp-worker-hover-retry {
        margin-left: 5px;
        padding: 0;
        border: 0;
        background: transparent;
        color: #276f91;
        font: inherit;
        text-decoration: underline;
        cursor: pointer;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function createWorkerHoverHead(name) {
    const head = document.createElement('div');
    head.className = 'tp-worker-hover-head';
    const nameElement = document.createElement('span');
    nameElement.className = 'tp-worker-hover-name';
    nameElement.textContent = name;
    const period = document.createElement('span');
    period.className = 'tp-worker-hover-period';
    period.textContent = 'Vagthistorik';
    head.append(nameElement, period);
    return head;
  }

  function createWorkerHoverRow({ label, value, detail = '', href }) {
    const link = document.createElement('a');
    link.className = 'tp-worker-hover-row';
    if (href) link.href = href;

    const labelElement = document.createElement('span');
    labelElement.className = 'tp-worker-hover-label';
    labelElement.textContent = label;

    const valueElement = document.createElement('span');
    valueElement.className = 'tp-worker-hover-value';
    const strong = document.createElement('strong');
    strong.textContent = value === null || value === undefined ? '–' : String(value);
    if (value === null || value === undefined) link.title = 'Kunne ikke kontrolleres';
    valueElement.appendChild(strong);
    if (detail) {
      const detailElement = document.createElement('span');
      detailElement.className = 'tp-worker-hover-detail';
      detailElement.textContent = detail;
      valueElement.appendChild(detailElement);
    }

    const arrow = document.createElement('span');
    arrow.className = 'tp-worker-hover-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = href ? '›' : '';
    link.append(labelElement, valueElement, arrow);
    return link;
  }

  function createWorkerCompletedRow({ recentValue, totalValue, href }) {
    const link = document.createElement('a');
    link.className = 'tp-worker-hover-row tp-worker-hover-row-completed';
    link.href = href;

    const label = document.createElement('span');
    label.className = 'tp-worker-hover-label';
    label.textContent = 'Afholdte vagter';

    const counts = document.createElement('span');
    counts.className = 'tp-worker-hover-counts';
    for (const [value, caption] of [[recentValue, '90 dage'], [totalValue, 'I alt']]) {
      const count = document.createElement('span');
      count.className = 'tp-worker-hover-count';
      const strong = document.createElement('strong');
      strong.textContent = value === null || value === undefined ? '–' : String(value);
      const small = document.createElement('small');
      small.textContent = caption;
      count.append(strong, small);
      counts.appendChild(count);
    }

    const arrow = document.createElement('span');
    arrow.className = 'tp-worker-hover-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '›';
    link.append(label, counts, arrow);
    return link;
  }

  function renderWorkerHoverLoading(popover, context) {
    const loading = document.createElement('div');
    loading.className = 'tp-worker-hover-loading';
    loading.textContent = 'Henter vikaroverblik…';
    popover.replaceChildren(createWorkerHoverHead(context.name), loading);
  }

  function renderWorkerHoverData(popover, context, data) {
    const completed = createWorkerCompletedRow({
      recentValue: data.completedShifts,
      totalValue: data.historySource ? '…' : data.totalCompletedShifts,
      href: buildWorkerProfileURL(context.workerId, '#vagter')
    });
    const completion = createWorkerHoverRow({
      label: 'Show-up score',
      value: data.historySource ? '…' : (data.completionText ?? '–')
    });
    completion.dataset.workerCompletion = 'true';
    const pair = document.createElement('div');
    pair.className = 'tp-worker-hover-pair';
    pair.append(
      createWorkerHoverRow({
        label: 'Klager',
        value: data.complaints,
        href: buildWorkerProfileURL(context.workerId, '#klager')
      }),
      createWorkerHoverRow({
        label: 'Blokeringer',
        value: data.blockings,
        href: buildWorkerProfileURL(context.workerId, '#blokeringer')
      })
    );
    popover.replaceChildren(
      createWorkerHoverHead(context.name),
      completion,
      createWorkerCustomerHistoryRow(context, data),
      completed,
      pair
    );
  }

  function createWorkerCustomerHistoryRow(context, data) {
    const customer = createWorkerHoverRow({label:'Tidligere vagter hos kunde', detail:'I alt', value:data.customerPending ? '…' : data.customerShifts});
    customer.dataset.customerHistory = 'true';
    customer.title = context.customerNumber ? 'Afholdte vagter i alt hos kunde ' + context.customerNumber : 'Kundenummer kunne ikke bestemmes';
    if (!data.customerPending && data.customerShifts == null) customer.title = 'Kundehistorik kunne ikke kontrolleres';
    return customer;
  }

  function renderWorkerHoverError(popover, context, retry) {
    const error = document.createElement('div');
    error.className = 'tp-worker-hover-error';
    error.appendChild(document.createTextNode('Data kunne ikke hentes.'));
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tp-worker-hover-retry';
    button.textContent = 'Prøv igen';
    button.addEventListener('click', retry, { once: true });
    error.appendChild(button);
    popover.replaceChildren(createWorkerHoverHead(context.name), error);
  }

  function findWorkerHoverContext(image, withCustomer = true) {
    const row = image.closest(WORKER_ROW_SELECTOR);
    const workerId = row?.id.match(/^row_(\d+)$/)?.[1];
    const photo = String(image.getAttribute('src') || '').split('/vikarimages/');
    if (!row || !workerId || photo.length !== 2 || !photo[1].startsWith(workerId + '/')) return null;
    const profileLinks = Array.from(row.querySelectorAll('a[href*="page=showvikaroplysninger"][href*="vikar_id="]'));
    for (const link of profileLinks) {
      let url;
      try { url = new URL(link.href); } catch { return null; }
      const pages = url.searchParams.getAll('page'), workers = url.searchParams.getAll('vikar_id');
      // Book vagt uses query-relative shortcuts alongside absolute profile links.
      if (url.origin !== ORIGIN || (url.pathname !== '/index.php' && url.pathname !== '/') ||
          pages.length !== 1 || pages[0] !== 'showvikaroplysninger' ||
          workers.length !== 1 || workers[0] !== workerId) return null;
    }
    const nameLink = profileLinks.find(link => {
      const href = String(link.getAttribute('href') || '');
      const text = normalizeText(link.textContent);
      return href.startsWith('/index.php') && !href.includes('#') && text && !/^\d+$/.test(text);
    }) || profileLinks.find(link => {
      const text = normalizeText(link.textContent);
      return text && !/^\d+$/.test(text) && !/^(Kalender|Stamdata|Kommunikation|Log)$/i.test(text);
    });
    const name = normalizeText(nameLink?.textContent);
    return name ? { workerId, name, customerNumber: withCustomer ? readWorkerCustomerNumber() : '' } : null;
  }

  function positionWorkerHover(popover, image) {
    const imageRect = image.getBoundingClientRect();
    const popoverRect = popover.getBoundingClientRect();
    const gap = 5;
    let left = imageRect.right + gap;
    let top = imageRect.top;
    if (left + popoverRect.width > window.innerWidth - gap) {
      left = imageRect.left - popoverRect.width - gap;
      if (left < gap) {
        // Keep the pointer on the photo when neither side has room for the card.
        left = imageRect.left;
        const below = window.innerHeight - imageRect.bottom;
        top = below >= imageRect.top ? imageRect.bottom + gap : imageRect.top - popoverRect.height - gap;
      }
    }
    left = Math.max(gap, Math.min(left, window.innerWidth - popoverRect.width - gap));
    top = Math.max(gap, Math.min(top, window.innerHeight - popoverRect.height - gap));
    popover.style.left = Math.round(left) + 'px';
    popover.style.top = Math.round(top) + 'px';
  }

  function initWorkerProfileHover() {
    const page = new URL(globalThis.location.href).searchParams.get('page');
    if (page !== 'findvikar' || document.getElementById('tpWorkerHoverPopover')) return;
    injectWorkerHoverStyles();

    const popover = document.createElement('aside');
    popover.id = 'tpWorkerHoverPopover';
    popover.className = 'tp-worker-hover-popover';
    popover.setAttribute('aria-live', 'polite');
    popover.setAttribute('role', 'dialog');
    popover.tabIndex = -1;
    popover.dataset.open = 'false';
    document.body.appendChild(popover);

    let activeImage = null;
    let activeContext = null;
    let hideTimer = null;
    let requestGeneration = 0;

    const cancelHide = () => {
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = null;
    };
    const hasFocus = () => popover.contains(document.activeElement) || document.activeElement === activeImage;
    const hasCurrentIdentity = () => {
      if (!activeImage?.isConnected || !activeContext) return false;
      const live = findWorkerHoverContext(activeImage, false);
      return live?.workerId === activeContext.workerId && live.name === activeContext.name;
    };
    // Only the opened row needs watching for in-place profile replacements.
    const identityObserver = new MutationObserver(() => {
      if (activeImage && !hasCurrentIdentity()) hide();
    });
    const hide = (restoreFocus = false) => {
      cancelHide();
      identityObserver.disconnect();
      const image = activeImage;
      requestGeneration++;
      popover.dataset.open = 'false';
      image?.setAttribute('aria-expanded', 'false');
      activeImage = null;
      activeContext = null;
      if (restoreFocus && image?.isConnected) image.focus({preventScroll:true});
    };
    const hideSoon = () => {
      cancelHide();
      if (hasFocus()) return;
      hideTimer = setTimeout(() => {
        if (!hasFocus()) hide();
      }, WORKER_HOVER_HIDE_MS);
    };
    const loadActiveWorker = async () => {
      if (!activeImage || !activeContext) return;
      const generation = ++requestGeneration;
      if (popover.contains(document.activeElement)) popover.focus({preventScroll:true});
      renderWorkerHoverLoading(popover, activeContext);
      positionWorkerHover(popover, activeImage);
      try {
        const context = activeContext;
        const isCurrent = () => generation === requestGeneration && hasCurrentIdentity();
        let shown = false;
        const showBase = data => {
          if (shown || !isCurrent()) return;
          renderWorkerHoverData(popover, context, {...data, customerPending:!!context.customerNumber && data.historySource !== null});
          positionWorkerHover(popover, activeImage);
          shown = true;
        };
        const data = await getWorkerHoverData(context.workerId, isCurrent, showBase);
        if (!isCurrent() || !data) return;
        showBase(data);
        // Update numbers in place to keep focus on the existing profile links.
        let customerShifts = null;
        if (data.historySource) {
          const history = await getWorkerCompletionHistory(context.workerId, data).catch(() => null);
          if (!isCurrent()) return;
          popover.querySelector('[data-worker-completion] strong').textContent = history?.completionText ?? '–';
          popover.querySelector('.tp-worker-hover-count:last-child strong').textContent = history?.totalCompletedShifts ?? '–';
          if (history?.byCustomer && context.customerNumber) {
            customerShifts = history.byCustomer[context.customerNumber] ?? 0;
          }
        } else if (data.byCustomer) {
          if (context.customerNumber) customerShifts = data.byCustomer[context.customerNumber] ?? 0;
        } else if (data.historySource === undefined) {
          // Legacy cached summaries use the separate customer cache. An incomplete fresh profile must not.
          customerShifts = await getWorkerCustomerHistory(context.workerId, context.customerNumber).catch(() => null);
          if (!isCurrent()) return;
          if (customerShifts != null && data.totalCompletedShifts != null && customerShifts > data.totalCompletedShifts) {
            popover.querySelector('.tp-worker-hover-count:last-child strong').textContent = '–';
          }
        }
        popover.querySelector('[data-customer-history]')?.replaceWith(createWorkerCustomerHistoryRow(context, {customerShifts}));
        positionWorkerHover(popover, activeImage);
      } catch (error) {
        if (generation !== requestGeneration || !hasCurrentIdentity()) return;
        diagnostics.record('worker','error',{outcome:diagnostics.errorKind(error)},true);
        console.warn('[TP][VIKARHOVER] Kunne ikke hente data', diagnostics.errorKind(error));
        renderWorkerHoverError(popover, activeContext, loadActiveWorker);
        positionWorkerHover(popover, activeImage);
      }
    };
    const prepareImage = image => {
      const context = findWorkerHoverContext(image, false);
      if (!context) return null;
      image.classList.add('tp-worker-hover-trigger');
      image.tabIndex = 0;
      image.setAttribute('role', 'button');
      image.setAttribute('aria-label', 'Vikaroverblik for ' + context.name);
      image.setAttribute('aria-haspopup', 'dialog');
      image.setAttribute('aria-controls', popover.id);
      image.setAttribute('aria-expanded', image === activeImage ? 'true' : 'false');
      return context;
    };
    const showForImage = (image, keyboard = false) => {
      const context = prepareImage(image);
      if (!context) return;
      cancelHide();
      if (image === activeImage) {
        if (keyboard) popover.focus({preventScroll:true});
        return;
      }
      activeImage?.setAttribute('aria-expanded', 'false');
      activeImage = image;
      activeContext = {...context, customerNumber:readWorkerCustomerNumber()};
      identityObserver.disconnect();
      identityObserver.observe(image.closest(WORKER_ROW_SELECTOR), {subtree:true, childList:true,
        characterData:true, attributes:true, attributeFilter:['id','href','src']});
      popover.dataset.open = 'true';
      popover.setAttribute('aria-label', 'Vikaroverblik for ' + context.name);
      image.setAttribute('aria-expanded', 'true');
      loadActiveWorker();
      if (keyboard) popover.focus({preventScroll:true});
    };
    const preparePhotos = root => {
      if (root.matches?.('img')) prepareImage(root);
      for (const image of root.querySelectorAll('img[src*="/vikarimages/"]')) prepareImage(image);
    };
    preparePhotos(document);
    const observer = new MutationObserver(records => {
      if (activeImage && !activeImage.isConnected) hide();
      const roots = new Set();
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType !== 1 || !node.isConnected || popover.contains(node)) continue;
        roots.add(node.closest(WORKER_ROW_SELECTOR) || node);
      }
      for (const root of roots) {
        let parent = root.parentElement;
        while (parent && !roots.has(parent)) parent = parent.parentElement;
        if (!parent) preparePhotos(root);
      }
    });
    observer.observe(document.body, {childList:true, subtree:true});
    // Focus makes photos reachable but never fetches; activation is explicit.
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && activeImage && (event.target === activeImage || popover.contains(event.target))) {
        event.preventDefault();
        event.stopPropagation();
        hide(true);
        return;
      }
      const image = event.target.closest?.('img');
      if ((event.key === 'Enter' || event.key === ' ') && image && findWorkerHoverContext(image, false)) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) showForImage(image, true);
      }
    });
    document.addEventListener('click', event => {
      const image = event.target.closest?.('img');
      if (!image || !findWorkerHoverContext(image, false)) return;
      event.preventDefault();
      event.stopPropagation();
      showForImage(image, true);
    }, true);
    document.addEventListener('focusin', event => {
      if (event.target === activeImage || popover.contains(event.target)) cancelHide();
      else if (activeImage) hideSoon();
    });
    document.addEventListener('focusout', event => {
      if ((event.target === activeImage || popover.contains(event.target)) &&
          event.relatedTarget !== activeImage && !popover.contains(event.relatedTarget)) hideSoon();
    });
    // Delegation also covers inserted/replaced worker rows before decoration runs.
    document.addEventListener('mouseover', event => {
      const image = event.target.closest?.('img');
      if (image && image !== activeImage && findWorkerHoverContext(image, false)) showForImage(image);
      else if (image === activeImage) cancelHide();
    });
    document.addEventListener('mouseout', event => {
      if (event.target === activeImage && !activeImage?.contains(event.relatedTarget)) hideSoon();
    });

    popover.addEventListener('mouseenter', cancelHide);
    popover.addEventListener('mouseleave', hideSoon);
    window.addEventListener('scroll', () => {
      if (activeImage && popover.dataset.open === 'true') positionWorkerHover(popover, activeImage);
    }, { passive: true });
    window.addEventListener('resize', () => {
      if (activeImage && popover.dataset.open === 'true') positionWorkerHover(popover, activeImage);
    });
  }

  function initWorkerProfileDeepLinks() {
    const page = new URL(globalThis.location.href).searchParams.get('page');
    if (page !== 'showvikaroplysninger') return;
    const parts = globalThis.location.hash.replace(/^#/, '').split(',');
    if (parts[0] !== 'vagter' || !parts[1]) return;
    const allowedSubtabs = new Set(['loenudbetalt', 'annullerede']);
    const subtab = allowedSubtabs.has(parts[1]) ? parts[1] : '';
    if (!subtab) return;

    let attempts = 0;
    const openSubtab = () => {
      const target = document.querySelector('#' + subtab + '_link .sub_ver3tab_content');
      if (target) {
        target.click();
        return;
      }
      attempts += 1;
      if (attempts < 20) setTimeout(openSubtab, 100);
    };
    openSubtab();
  }
  function profileHeadingMatches(anchor, fullName) {
    if (!fullName) return false;
    const parts = [...anchor.childNodes].filter(n => !n.matches?.('small,button,svg,[aria-hidden="true"]') &&
      (n.matches?.('a') || normalizeText(n.textContent)));
    // The trailing gift stays in textContent even when hidden. Keep any name text.
    const status = parts.at(-1);
    if (status?.matches?.('span') && /^🎁\uFE0F?$/.test(normalizeText(status.textContent))) parts.pop();
    const phone = parts.at(-2), badge = parts.at(-1);
    if (badge?.matches?.('span') && !badge.childElementCount && phone?.matches?.('a') && !normalizeText(phone.textContent)) {
      const icon = phone.querySelector(':scope > img:only-child');
      const file = icon?.getAttribute('src')?.split(/[?#]/,1)[0].split('/').pop();
      const profession = /^(?:SSA|SSH|SPL|Sygeplejerske|Sundhedshjælper|Social- og sundheds(?:assistent|hjælper))$/i;
      const roles = normalizeText(badge.textContent).split(/\s*[/,;|+]\s*/);
      if (file === 'phone.png' && roles.every(role => profession.test(role))) parts.pop();
    }
    return normalizeAuthorizationName(parts.map(n => n.textContent).join(' ')) === fullName;
  }

  function profileCompletionTarget() {
    const url = new URL(location.href);
    const workerId = url.searchParams.get('vikar_id');
    if (url.pathname !== '/index.php' || url.searchParams.get('page') !== 'showvikaroplysninger' ||
        url.searchParams.getAll('page').length !== 1 || !/^[1-9]\d*$/.test(workerId) ||
        url.searchParams.getAll('vikar_id').length !== 1) return null;
    const main = document.getElementById('themaincontent');
    if (!main) return null;
    // Same top-level profile heading as the annual check. Nested contact cards have their own h1.
    const headings = main.querySelectorAll(':scope > h1, :scope > .contentpadding > h1');
    const names = main.querySelectorAll('#navn'), numbers = main.querySelectorAll('#vikar_nr');
    if (headings.length !== 1 || names.length !== 1 || numbers.length !== 1) return null;
    const [anchor] = headings, [name] = names, [number] = numbers;
    if (!name.value?.trim() || !number.value?.trim() || !anchor.getClientRects().length ||
        anchor.closest('[hidden],[aria-hidden="true"]') || getComputedStyle(anchor).visibility !== 'visible') return null;
    const label = normalizeAuthorizationName(Array.from(anchor.childNodes,n=>n.textContent).join(' '));
    if (!profileHeadingMatches(anchor, normalizeAuthorizationName(name.value))) return null;
    // The personnel number is not vikar_id. Use it only to detect changes.
    if (!workerProfileIdsMatch(main, workerId)) return null;
    return {workerId, main, anchor, label, name, number};
  }

  function drawProfileCompletion(row, text) {
    const label = document.createElement('span');
    label.textContent = 'Show-up score';
    const value = document.createElement('strong');
    value.textContent = text || '–';
    row.replaceChildren(label,value);
    const match = /^([<>]?)(\d{1,3},\d) %$/.exec(text || '');
    if (!match) return;
    const percent = Number(match[2].replace(',','.'));
    if (!(percent >= 0 && percent <= 100)) return;
    // A continuous clip across five equal cells, never rounded to a rating.
    const stars = document.createElement('span');
    stars.dataset.fill = String(percent);
    stars.setAttribute('aria-hidden','true');
    stars.title = 'Show-up score på en skala fra 0 til 5 stjerner';
    stars.style.cssText = 'display:block;position:relative;width:100px;height:20px;flex:none;color:#c6d6e0';
    const ns = 'http://www.w3.org/2000/svg';
    const track = document.createElementNS(ns,'svg');
    track.setAttribute('viewBox','0 0 100 20');
    track.setAttribute('width','100');
    track.setAttribute('height','20');
    track.setAttribute('fill','currentColor');
    track.style.cssText = 'position:absolute;inset:0;display:block';
    for (let i=0;i<5;i++) {
      const star = document.createElementNS(ns,'path');
      star.setAttribute('d','M10 1.1 12.8 6.8 19 7.7 14.5 12.1 15.6 18.4 10 15.4 4.4 18.4 5.5 12.1 1 7.7 7.2 6.8Z');
      star.setAttribute('transform','translate('+(i*20)+' 0)');
      track.append(star);
    }
    const filled = track.cloneNode(true);
    filled.style.color = '#12547a';
    filled.style.clipPath = 'inset(0 '+(100-percent)+'% 0 0)';
    stars.append(track,filled);
    row.append(stars);
  }

  function initProfileCompletion() {
    if (document.getElementById('tpProfileCompletion')) return;
    const target = profileCompletionTarget();
    if (!target) return;
    const {workerId,main,anchor,label,name,number} = target;
    const initialName = name.value, initialNumber = number.value;
    const row = document.createElement('div');
    row.id = 'tpProfileCompletion';
    row.setAttribute('role','status');
    row.setAttribute('aria-live','polite');
    row.style.cssText = 'display:flex;align-items:center;gap:6px 12px;flex-wrap:wrap;box-sizing:border-box;'+
      'width:fit-content;max-width:100%;margin:0 0 14px;padding:0;'+
      'font:600 14px/1.35 "Segoe UI",sans-serif;font-variant-numeric:tabular-nums;color:#163249;overflow-wrap:anywhere';
    // The host can indent the heading itself, independently of the profile container.
    const headingStyle = getComputedStyle(anchor);
    const indent = ['marginLeft','borderLeftWidth','paddingLeft'].reduce((sum,key)=>sum+(parseFloat(headingStyle[key])||0),0);
    if (indent > 0) row.style.paddingLeft = 'min('+indent+'px, 25%)';
    anchor.after(row);

    const types = [...WORKER_COMPLETED_TYPES,...WORKER_CANCELLED_TYPES];
    const tabs = types.map(type=>'#'+type+'_link').join(',');
    const identity = '#navn,#vikar_nr,input[name="vikar_id"],input#vikar_id';
    const includes = (element,selector) => element.nodeType === 1 &&
      (element.matches(selector) || (element.childElementCount && element.querySelector(selector)));
    let expires = 0, pending = false, timer = null, previousCounts = null;
    const events = new AbortController();
    const observer = new MutationObserver(records => {
      if (!anchor.isConnected || !name.isConnected || !number.isConnected || !row.isConnected) { dispose(); return; }
      let checkTarget = false, checkCounts = false;
      for (const record of records) {
        if (row.contains(record.target)) continue;
        const element = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        if (record.target === main || record.target === anchor.parentElement || anchor.contains(record.target) ||
            (record.type === 'attributes' && element?.contains(anchor))) checkTarget = true;
        if (element === name || element === number || element?.matches(identity)) checkTarget = true;
        if (element?.closest(tabs)) checkCounts = true;
        for (const node of [...record.addedNodes,...record.removedNodes]) {
          if (includes(node,identity)) checkTarget = true;
          if (includes(node,tabs)) checkCounts = true;
        }
      }
      if (checkTarget && !current()) return;
      if (checkCounts && !pending && previousCounts) {
        const changed = workerHistoryCounts(main,types);
        if (types.some(t=>previousCounts[t]!==changed[t])) {
          expires = 0;
          void refresh(true);
        }
      }
    });
    const dispose = () => {
      events.abort();
      clearTimeout(timer);
      observer.disconnect();
      row.remove();
    };
    const current = () => {
      if (events.signal.aborted) return false;
      const live = profileCompletionTarget();
      if (live?.workerId !== workerId || live.name !== name || live.number !== number || live.anchor !== anchor || live.label !== label ||
          row.previousElementSibling !== anchor ||
          name.value !== initialName || number.value !== initialNumber || !row.isConnected) {
        dispose();
        return false;
      }
      return true;
    };
    const refresh = async (changed=false) => {
      if (!current() || pending || now() < expires) return;
      clearTimeout(timer);
      if (document.hidden) {
        drawProfileCompletion(row,null);
        return;
      }
      pending = true;
      let text = null;
      const counts = workerHistoryCounts(main,types);
      previousCounts = counts;
      try {
        const cached = workerOverviewMemory.get(workerId);
        if (changed !== true && cached?.expires > now() && cached.data.completionText) {
          text = cached.data.completionText;
          expires = cached.expires;
        } else if (types.every(t=>Number.isSafeInteger(counts[t])) && types.some(t=>counts[t]>0)) {
          drawProfileCompletion(row,'…');
          const cancellations = await fetchWorkerCancellationSummary(workerId);
          if (!current()) return;
          // Use the photo's exact verification, deduplication and Danish end time.
          // A profile has no 90-day stats. Never cache it as a complete photo.
          const history = await getWorkerCompletionHistory(workerId,{
            completedShifts:null, historySource:{counts,cancellations}
          });
          text = history?.completionText;
        }
      } catch {
        text = null;
      } finally {
        pending = false;
        if (current()) {
          // Compare once after the whole request, including failures. Coalesce
          // intermediate changes and bypass any older photo result on retry.
          const latest = workerHistoryCounts(main,types);
          if (types.some(t=>latest[t]!==counts[t])) {
            expires = 0;
            void refresh(true);
          } else {
            if (expires <= now()) expires = now()+WORKER_HOVER_CACHE_MS;
            drawProfileCompletion(row,text);
            timer = setTimeout(refresh,Math.max(1,expires-now()));
          }
        }
      }
    };
    const options = {signal:events.signal};
    for (const field of [name,number]) {
      for (const event of ['input','change']) field.addEventListener(event,current,options);
    }
    for (const event of ['popstate','pageshow','hashchange']) window.addEventListener(event,refresh,options);
    document.addEventListener('visibilitychange',refresh,options);
    observer.observe(main,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['id','value','hidden','aria-hidden']});
    void refresh();
  }

  function parseCprBirthDate(value) {
    const digits = String(value || '').replace(/\D/g, '');
    if (digits.length !== 10 || /^(?:0{6}|9{6})/.test(digits)) return '';

    const day = Number(digits.slice(0, 2));
    const month = Number(digits.slice(2, 4));
    const shortYear = Number(digits.slice(4, 6));
    const centuryDigit = Number(digits[6]);
    let year;

    if (centuryDigit <= 3) year = 1900 + shortYear;
    else if (centuryDigit === 4 || centuryDigit === 9) year = (shortYear <= 36 ? 2000 : 1900) + shortYear;
    else year = (shortYear <= 57 ? 2000 : 1800) + shortYear;

    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day ||
      date.getTime() > Date.now()
    ) return '';

    return [
      String(year).padStart(4, '0'),
      String(month).padStart(2, '0'),
      String(day).padStart(2, '0')
    ].join('-');
  }

  function getAuthorizationProfession(value) {
    const profession = normalizeText(value).toLocaleLowerCase('da');
    if (/\bssa\b/.test(profession) || profession.includes('social- og sundhedsassistent')) {
      return { code: '5152', label: 'SSA' };
    }
    if (/\bspl\b/.test(profession) || profession.includes('sygeplejerske')) {
      return { code: '5166', label: 'SPL' };
    }
    return null;
  }

  function formatIsoDate(date = new Date()) {
    return [
      String(date.getFullYear()).padStart(4, '0'),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')
    ].join('-');
  }

  function buildAuthorizationLookupURL(profile, referenceDate = new Date()) {
    const birthDateFrom = new Date(profile.birthDate + 'T00:00:00Z');
    birthDateFrom.setUTCDate(birthDateFrom.getUTCDate() - 1);
    // The live REST endpoint currently treats the From boundary as exclusive.
    const params = new URLSearchParams({
      Name: profile.name,
      BirthdayFrom: birthDateFrom.toISOString().slice(0, 10),
      BirthdayTo: profile.birthDate,
      AuthorizationDateFrom: '1899-12-31',
      AuthorizationDateTo: formatIsoDate(referenceDate),
      ProfessionGroup: profile.professionCode,
      AuthorizationStatus: 'NotSpecified',
      SeventyFiveYearsRule: 'NotSpecified'
    });
    return AUTREG_API_URL + '?' + params.toString();
  }

  function normalizeAuthorizationName(value) {
    return normalizeText(value)
      .normalize('NFC')
      .toLocaleLowerCase('da')
      .replace(/[^a-z0-9\u00c0-\u024f]+/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function getAuthorizationLookupMatches(payload, profile) {
    const records = payload?.GetHealthProfessionalsResult;
    if (!Array.isArray(records) || records.some(record => typeof record?.AuthorizationID !== 'string')) {
      throw new Error('Autorisationsregisteret returnerede et ukendt svarformat');
    }
    const expectedName = normalizeAuthorizationName(profile.name);
    const matches = records.filter(record => {
      const birthDate = String(record?.BirthDate || '').slice(0, 10);
      const professionCode = String(record?.ProfessionCode || '');
      const returnedName = normalizeAuthorizationName([record?.FirstName, record?.LastName].filter(Boolean).join(' '));
      const nameMatches = returnedName && returnedName === expectedName;
      return birthDate === profile.birthDate && professionCode === profile.professionCode && nameMatches && normalizeText(record?.AuthorizationID);
    });
    const uniqueMatches = new Map(matches.map(record => [
      String(record.AuthorizationID),
      record
    ]));
    return [...uniqueMatches.values()];
  }

  function authorizationRecordState(record) {
    const value = record?.AuthorizationValid;
    if (value === false || /^(?:false|invalid|ugyldig)$/i.test(String(value))) return 'invalid';
    if (!(value === true || /^(?:true|valid|gyldig)$/i.test(String(value)))) return 'unknown';
    if ([record.TempAuthorizationBegin, record.TempAuthorizationEnd].some(isMalformedAuthorizationDate)) return 'unknown';
    if (isMeaningfulAuthorizationDate(record.TempAuthorizationEnd) && String(record.TempAuthorizationEnd).slice(0, 10) < formatIsoDate()) return 'invalid';
    if (isMeaningfulAuthorizationDate(record.TempAuthorizationBegin) && String(record.TempAuthorizationBegin).slice(0, 10) > formatIsoDate()) return 'unknown';
    return isTemporaryAuthorization(record) ? 'temporary' : 'valid';
  }

  async function findAuthorizationRecords(profile) {
    const payload = await fetchPublicJson(buildAuthorizationLookupURL(profile));
    const exact = getAuthorizationLookupMatches(payload, profile);
    if (exact.length === 1) return {exact:exact[0], candidates:[]};
    // Names in Temponizer may omit middle names. DOB and profession stay mandatory.
    const expanded = await fetchPublicJson(buildAuthorizationLookupURL({...profile, name:''}));
    getAuthorizationLookupMatches(expanded, profile); // Validate the response contract.
    const candidates = expanded.GetHealthProfessionalsResult.filter(record =>
      String(record?.BirthDate || '').slice(0, 10) === profile.birthDate &&
      String(record?.ProfessionCode || '') === profile.professionCode &&
      normalizeText(record?.FirstName) && normalizeText(record?.LastName) && normalizeText(record?.AuthorizationID));
    const unique = [...new Map(candidates.map(record => [String(record.AuthorizationID), record])).values()];
    if (unique.length > 30) throw new Error('For mange mulige autorisationsmatch');
    const exactExpanded = getAuthorizationLookupMatches({GetHealthProfessionalsResult:unique}, profile);
    return {exact:exactExpanded.length === 1 ? exactExpanded[0] : null, candidates:unique};
  }

  function isMeaningfulAuthorizationDate(value) {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:T([0-2]\d):([0-5]\d):([0-5]\d)(?:\.\d+)?(?:Z|[+-]([0-2]\d):([0-5]\d))?)?$/);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (year < 1800 || year > 2999 || Number(match[4] || 0) > 23 || Number(match[7] || 0) > 23) return false;
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  }

  function isMalformedAuthorizationDate(value) {
    if (value === undefined || value === null || value === '') return false;
    if (/^0001-01-01(?:T00:00:00(?:\.0+)?(?:Z|[+-]00:00)?)?$/.test(String(value))) return false;
    return !isMeaningfulAuthorizationDate(value);
  }

  function formatAuthorizationDate(value) {
    if (!isMeaningfulAuthorizationDate(value)) return 'Ikke oplyst';
    const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return [match[3], match[2], match[1]].join('.');
  }

  function getAuthorizationSpecialities(record) {
    const source = record?.Specialities;
    const items = Array.isArray(source)
      ? source
      : Array.isArray(source?.GetSpecialitiesResult)
        ? source.GetSpecialitiesResult
        : source ? [source] : [];
    const names = items.map(item => {
      if (typeof item === 'string') return normalizeText(item);
      return normalizeText(
        item?.SpecialityName ||
        item?.SpecialityCodeName ||
        item?.Name ||
        item?.Title ||
        ''
      );
    }).filter(Boolean);
    return [...new Set(names)].join(', ') || 'Ingen registreret';
  }

  function isTemporaryAuthorization(record) {
    return isMeaningfulAuthorizationDate(record?.TempAuthorizationBegin) ||
      isMeaningfulAuthorizationDate(record?.TempAuthorizationEnd);
  }

  function getAuthorizationType(record) {
    const returnedType = normalizeText(record?.AuthorizationTypeName || record?.AuthorizationType);
    if (returnedType) return returnedType;
    if ([record?.TempAuthorizationBegin, record?.TempAuthorizationEnd].some(isMalformedAuthorizationDate)) return 'Ikke oplyst';
    return isTemporaryAuthorization(record) ? 'Midlertidig autorisation' : 'Varig autorisation';
  }

  function buildAuthorizationRegisterURL(record, profile) {
    const query = normalizeText(record?.AuthorizationID || profile?.name);
    const url = new URL('https://autregweb.stps.dk/da/searchResults');
    if (query) url.searchParams.set('quickSearch', query);
    return url.href;
  }

  function fetchPublicJson(url) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        headers: { 'Accept': 'application/json' },
        anonymous: true,
        timeout: FETCH_TIMEOUT_MS,
        onload: response => {
          if (response.status < 200 || response.status >= 300) {
            reject(new Error('HTTP ' + response.status));
            return;
          }
          try {
            resolve(JSON.parse(response.responseText || '{}'));
          } catch (_) {
            reject(new Error('Ugyldigt svar'));
          }
        },
        onerror: () => reject(new Error('Netvaerksfejl')),
        ontimeout: () => reject(new Error('Timeout'))
      });
    });
  }

  function readAuthorizationProfile() {
    const name = normalizeText(document.getElementById('navn')?.value);
    const birthDate = parseCprBirthDate(document.getElementById('cpr_nr')?.value);
    const heading = document.querySelector('#themaincontent h1')?.textContent || '';
    const profession = getAuthorizationProfession(heading);
    return {
      name,
      birthDate,
      professionCode: profession?.code || '',
      professionLabel: profession?.label || ''
    };
  }

  function injectAuthorizationLookupStyles() {
    if (document.getElementById('tpAuthorizationLookupStyles')) return;
    const style = document.createElement('style');
    style.id = 'tpAuthorizationLookupStyles';
    style.textContent = `
      #tpAuthorizationLookup {
        margin-top: 5px;
        width: 152px;
        max-width: 100%;
      }
      #tpAuthorizationLookupButton {
        box-sizing: border-box;
        width: 152px;
        max-width: 100%;
        height: 28px;
        margin: 0;
        padding: 0 9px;
        border: 1px solid #559a25;
        border-radius: 3px;
        background: #69ad2f;
        color: #ffffff;
        font: 600 11px/26px Arial, sans-serif;
        letter-spacing: 0;
        text-align: center;
        white-space: nowrap;
        cursor: pointer;
      }
      #tpAuthorizationLookupButton:hover,
      #tpAuthorizationLookupButton:focus-visible {
        background: #589a27;
        outline: 2px solid #287ca5;
        outline-offset: 1px;
      }
      #tpAuthorizationLookupButton:disabled {
        border-color: #9aa4a9;
        background: #aeb6ba;
        cursor: wait;
      }
      #tpAuthorizationLookupPopup {
        position: fixed;
        z-index: 2147483646;
        box-sizing: border-box;
        width: 330px;
        max-width: calc(100vw - 20px);
        max-height: calc(100vh - 20px);
        overflow: auto;
        border: 1px solid #9fa9ae;
        border-radius: 4px;
        background: #ffffff;
        color: #252c30;
        box-shadow: 0 7px 18px rgba(39, 48, 54, 0.2);
        font: 12px/16px Arial, sans-serif;
        letter-spacing: 0;
        text-align: left;
      }
      #tpAuthorizationLookupPopup[hidden] { display: none; }
      #tpAuthorizationLookupPopupHeader {
        display: grid;
        grid-template-columns: 28px minmax(0, 1fr) 28px;
        gap: 8px;
        align-items: center;
        padding: 10px;
        border-bottom: 1px solid #d6dbdd;
        background: #edf5e8;
      }
      #tpAuthorizationLookupPopup[data-state="temporary"] #tpAuthorizationLookupPopupHeader,
      #tpAuthorizationLookupPopup[data-state="warning"] #tpAuthorizationLookupPopupHeader,
      #tpAuthorizationLookupPopup[data-state="loading"] #tpAuthorizationLookupPopupHeader {
        background: #fff5d9;
      }
      #tpAuthorizationLookupPopup[data-state="missing"] #tpAuthorizationLookupPopupHeader {
        background: #faeaea;
      }
      #tpAuthorizationLookupPopupIcon {
        display: grid;
        place-items: center;
        width: 28px;
        height: 28px;
        color: #4d8a28;
        font-size: 19px;
        font-weight: 700;
      }
      #tpAuthorizationLookupPopup[data-state="temporary"] #tpAuthorizationLookupPopupIcon,
      #tpAuthorizationLookupPopup[data-state="warning"] #tpAuthorizationLookupPopupIcon,
      #tpAuthorizationLookupPopup[data-state="loading"] #tpAuthorizationLookupPopupIcon {
        color: #9a6a0d;
      }
      #tpAuthorizationLookupPopup[data-state="missing"] #tpAuthorizationLookupPopupIcon {
        color: #a53f3f;
      }
      #tpAuthorizationLookupPopupTitle,
      #tpAuthorizationLookupPopupSubtitle {
        display: block;
        min-width: 0;
        overflow-wrap: anywhere;
      }
      #tpAuthorizationLookupPopupTitle {
        margin-bottom: 2px;
        font-weight: 600;
      }
      #tpAuthorizationLookupPopupSubtitle { color: #5b656a; }
      #tpAuthorizationLookupPopupClose {
        display: grid;
        place-items: center;
        width: 28px;
        height: 28px;
        padding: 0;
        border: 0;
        background: transparent;
        color: #4b555a;
        font: 20px/28px Arial, sans-serif;
        cursor: pointer;
      }
      #tpAuthorizationLookupPopupClose:hover,
      #tpAuthorizationLookupPopupClose:focus-visible {
        color: #172126;
        outline: 2px solid #287ca5;
        outline-offset: -2px;
      }
      #tpAuthorizationLookupDetails {
        margin: 0;
        padding: 5px 10px;
      }
      #tpAuthorizationLookupDetails[hidden] { display: none; }
      #tpAuthorizationLookupDetails > div {
        display: grid;
        grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
        gap: 10px;
        padding: 6px 0;
        border-bottom: 1px solid #e3e6e8;
      }
      #tpAuthorizationLookupDetails > div:last-child { border-bottom: 0; }
      #tpAuthorizationLookupDetails dt { color: #687278; }
      #tpAuthorizationLookupDetails dt { min-width: 0; overflow-wrap: anywhere; }
      #tpAuthorizationCandidates { padding: 0 10px; }
      #tpAuthorizationCandidates > div { padding: 8px 0; border-bottom: 1px solid #e3e6e8; overflow-wrap: anywhere; }
      #tpAuthorizationCandidates strong, #tpAuthorizationCandidates span { display: block; margin-bottom: 4px; }
      #tpAuthorizationCandidates button, #tpAuthorizationSearch button {
        font: inherit; padding: 4px 7px; border: 1px solid #aab2b6; border-radius: 3px;
        background: #f5f6f6; color: #245c75; cursor: pointer;
      }
      #tpAuthorizationSearch { padding: 8px 10px; border-top: 1px solid #d6dbdd; }
      #tpAuthorizationSearch label { display: block; margin-bottom: 4px; }
      #tpAuthorizationSearch > div { display: flex; gap: 6px; }
      #tpAuthorizationSearch input { width: 100%; min-width: 0; box-sizing: border-box; font: inherit; padding: 5px; }
      #tpAuthorizationCandidates[hidden], #tpAuthorizationSearch[hidden] { display: none; }
      #tpAuthorizationLookupDetails dd {
        min-width: 0;
        margin: 0;
        overflow-wrap: anywhere;
        font-weight: 600;
      }
      #tpAuthorizationLookupPopupFooter {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 10px;
        border-top: 1px solid #d6dbdd;
        background: #f2f4f5;
      }
      #tpAuthorizationLookupPopupFooter > span {
        color: #6a7479;
        font-size: 11px;
      }
      #tpAuthorizationLookupRegisterLink {
        flex: 0 0 auto;
        color: #176b94;
        font: 600 11px/16px Arial, sans-serif;
        text-decoration: none;
      }
      #tpAuthorizationLookupRegisterLink:hover,
      #tpAuthorizationLookupRegisterLink:focus-visible { text-decoration: underline; }
      @media (max-width: 380px) {
        #tpAuthorizationLookupPopupFooter {
          align-items: flex-start;
          flex-direction: column;
        }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function positionAuthorizationLookupPopup(button, popup) {
    if (!button || !popup || popup.hidden) return;
    const gap = 6;
    const edge = 10;
    const buttonRect = button.getBoundingClientRect();
    const popupRect = popup.getBoundingClientRect();
    const maxLeft = Math.max(edge, globalThis.innerWidth - popupRect.width - edge);
    const left = Math.max(edge, Math.min(buttonRect.right - popupRect.width, maxLeft));
    let top = buttonRect.bottom + gap;
    if (top + popupRect.height > globalThis.innerHeight - edge && buttonRect.top - popupRect.height - gap >= edge) {
      top = buttonRect.top - popupRect.height - gap;
    }
    const maxTop = Math.max(edge, globalThis.innerHeight - popupRect.height - edge);
    popup.style.left = Math.round(left) + 'px';
    popup.style.top = Math.round(Math.max(edge, Math.min(top, maxTop))) + 'px';
  }

  function closeAuthorizationLookupPopup(button, popup) {
    if (disposeAuthorizationNoteContext?.pendingWrite?.() &&
      !window.confirm('Kontrolnotatet er sendt, men gemningen er endnu uafklaret. Kontrollér Autorisationsbevis før et nyt forsøg. Luk alligevel?')) return;
    disposeAuthorizationNoteContext?.();
    if (!popup) return;
    popup.hidden = true;
    button?.setAttribute('aria-expanded', 'false');
  }

  function appendAuthorizationDetail(details, label, value) {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.textContent = value;
    row.append(term, description);
    details.appendChild(row);
  }

  function showAuthorizationLookupPopup(button, options) {
    const popup = document.getElementById('tpAuthorizationLookupPopup');
    if (!popup) return;
    popup.querySelector('[data-check-note]')?.remove();
    const state = options.state || 'warning';
    const icons = { success: '\u2713', temporary: '!', warning: '!', loading: '\u2026', missing: '\u00d7' };
    popup.dataset.state = state;
    popup.querySelector('#tpAuthorizationLookupPopupIcon').textContent = icons[state] || '!';
    popup.querySelector('#tpAuthorizationLookupPopupTitle').textContent = options.title || '';
    popup.querySelector('#tpAuthorizationLookupPopupSubtitle').textContent = options.subtitle || '';

    const details = popup.querySelector('#tpAuthorizationLookupDetails');
    details.replaceChildren();
    details.hidden = !options.record;
    if (options.record) {
      const record = options.record;
      appendAuthorizationDetail(details, 'Autorisations-ID', normalizeText(record.AuthorizationID) || 'Ikke oplyst');
      appendAuthorizationDetail(details, 'Autorisationsdato', formatAuthorizationDate(record.AuthorizationDate));
      appendAuthorizationDetail(details, 'Faggruppe', normalizeText(record.ProfessionCodeName) || options.profile?.professionLabel || 'Ikke oplyst');
      appendAuthorizationDetail(details, 'Type', getAuthorizationType(record));
      if (isMeaningfulAuthorizationDate(record.TempAuthorizationEnd)) {
        appendAuthorizationDetail(details, 'Gyldig til', formatAuthorizationDate(record.TempAuthorizationEnd));
      }
      appendAuthorizationDetail(details, 'Specialisering', getAuthorizationSpecialities(record));
    }

    const candidates = popup.querySelector('#tpAuthorizationCandidates');
    candidates.replaceChildren();
    candidates.hidden = !options.candidates?.length;
    for (const record of options.candidates || []) {
      const row = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = normalizeText(record.FirstName + ' ' + record.LastName);
      const identity = document.createElement('span');
      identity.textContent = formatAuthorizationDate(record.BirthDate) + ' · ' + options.profile.professionLabel + ' · ' + record.AuthorizationID;
      const confirm = document.createElement('button');
      confirm.type = 'button';
      confirm.textContent = 'Bekræft person';
      confirm.addEventListener('click', async () => {
        if (!authorizationProfileUnchanged(options.originalProfile)) {
          closeAuthorizationLookupPopup(button, popup);
          return;
        }
        button.disabled = true;
        try { await recordSingleAuthorizationCheck(button,record,options.noteContext,true); }
        finally { button.disabled = false; }
      });
      row.append(name, identity, confirm);
      candidates.appendChild(row);
    }
    const search = popup.querySelector('#tpAuthorizationSearch');
    search.hidden = !options.allowSearch;
    if (options.allowSearch) search.querySelector('input').value = options.profile?.name || '';

    const registerLink = popup.querySelector('#tpAuthorizationLookupRegisterLink');
    registerLink.href = buildAuthorizationRegisterURL(options.record, options.profile);
    popup.hidden = false;
    button?.setAttribute('aria-expanded', 'true');
    positionAuthorizationLookupPopup(button, popup);
  }

  function authorizationProfileUnchanged(profile) {
    const current = readAuthorizationProfile();
    return profile && ['name', 'birthDate', 'professionCode'].every(key => profile[key] === current[key]);
  }

  function showAuthorizationRecord(button, record, profile, state = authorizationRecordState(record)) {
    showAuthorizationLookupPopup(button, {
      state:state === 'valid' ? 'success' : state === 'invalid' ? 'missing' : 'warning',
      title:({valid:'Gyldig autorisation', temporary:'Midlertidig autorisation', invalid:'Autorisation ikke gyldig', unknown:'Gyldighed kunne ikke bekræftes'})[state],
      subtitle:normalizeText(record.FirstName + ' ' + record.LastName) + ' · ' + profile.professionLabel,
      record, profile
    });
  }

  async function runAuthorizationLookup(container, searchName) {
    const button = container.querySelector('#tpAuthorizationLookupButton');
    if (!button || button.disabled) return;
    const originalProfile = readAuthorizationProfile();
    const profile = {...originalProfile, name:searchName === undefined ? originalProfile.name : normalizeText(searchName)};

    if (!profile.name) {
      showAuthorizationLookupPopup(button, {
        state: 'warning',
        title: 'Navn mangler',
        subtitle: 'Navnet skal være udfyldt for at søge',
        profile
      });
      return;
    }
    if (!profile.birthDate) {
      showAuthorizationLookupPopup(button, {
        state: 'warning',
        title: 'CPR er ugyldigt',
        subtitle: 'Kontrollér CPR-nummeret og prøv igen',
        profile
      });
      return;
    }
    if (!profile.professionCode) {
      showAuthorizationLookupPopup(button, {
        state: 'warning',
        title: 'Uddannelsen understøttes ikke',
        subtitle: 'Automatisk opslag er endnu kun sat op for SSA og SPL',
        profile
      });
      return;
    }

    button.disabled = true;
    const noteContext = createSingleAuthorizationNoteContext(originalProfile);
    button.textContent = 'Kontrollerer...';
    showAuthorizationLookupPopup(button, {
      state: 'loading',
      title: 'Kontrollerer autorisation',
      subtitle: profile.name + ' \u00b7 ' + profile.professionLabel,
      profile
    });
    try {
      const result = await findAuthorizationRecords(profile);
      if (!authorizationProfileUnchanged(originalProfile)) {
        noteContext?.dispose();
        showAuthorizationLookupPopup(button, {state:'warning', title:'Oplysninger ændret', subtitle:'Start et nyt opslag', profile});
        return;
      }
      const alternateMatch = result.exact && normalizeAuthorizationName(profile.name) !== normalizeAuthorizationName(originalProfile.name);
      if (result.exact && !alternateMatch) {
        await recordSingleAuthorizationCheck(button,result.exact,noteContext);
      } else if (alternateMatch || result.candidates.length) {
        showAuthorizationLookupPopup(button, {
          state: 'warning',
          title: 'Bekræft den rigtige person',
          subtitle: 'Fødselsdato og faggruppe stemmer; kontrollér navnet',
          profile, originalProfile, noteContext, candidates:alternateMatch ? [result.exact] : result.candidates, allowSearch:true
        });
        if (alternateMatch) {
          const popup=document.getElementById('tpAuthorizationLookupPopup');
          const warning=document.createElement('p');
          warning.dataset.checkNote='';warning.setAttribute('role','status');
          warning.textContent='Kontrolnotat ikke gemt. Søgenavnet afviger fra profilen.';
          popup.insertBefore(warning,popup.querySelector('footer'));
          positionAuthorizationLookupPopup(button,popup);
        }
      } else {
        noteContext?.dispose();
        showAuthorizationLookupPopup(button, {
          state: 'missing',
          title: 'Ingen sikker autorisation fundet',
          subtitle: 'Prøv et andet søgenavn eller kontrollér registeret',
          profile, allowSearch:true
        });
      }
    } catch (error) {
      noteContext?.dispose();
      console.warn('[TP][ERR][AUTREG] Kontrol mislykkedes');
      diagnostics.record('authorization','error',{outcome:diagnostics.errorKind(error)},true);
      showAuthorizationLookupPopup(button, {
        state: 'warning',
        title: 'Kontrol mislykkedes',
        subtitle: 'Prøv igen eller åbn registeret manuelt',
        profile, allowSearch:true
      });
    } finally {
      button.disabled = false;
      button.textContent = 'Tjek autorisation';
    }
  }

  function initAuthorizationLookup() {
    const page = new URL(globalThis.location.href).searchParams.get('page');
    if (page !== 'showvikaroplysninger') return;
    injectAuthorizationLookupStyles();

    let attempts = 0;
    const attach = () => {
      if (document.getElementById('tpAuthorizationLookup')) return;
      const select = document.getElementById('misc_text_typer-22');
      if (!select?.parentElement) {
        attempts += 1;
        if (attempts < 30) setTimeout(attach, 100);
        return;
      }

      const container = document.createElement('div');
      container.id = 'tpAuthorizationLookup';

      const button = document.createElement('button');
      button.id = 'tpAuthorizationLookupButton';
      button.type = 'button';
      button.textContent = 'Tjek autorisation';
      button.title = 'Kontroller i Autorisationsregisteret';
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-expanded', 'false');
      button.setAttribute('aria-controls', 'tpAuthorizationLookupPopup');
      button.addEventListener('click', () => runAuthorizationLookup(container));

      const popup = document.createElement('aside');
      popup.id = 'tpAuthorizationLookupPopup';
      popup.setAttribute('role', 'dialog');
      popup.setAttribute('aria-modal', 'false');
      popup.setAttribute('aria-labelledby', 'tpAuthorizationLookupPopupTitle');
      popup.hidden = true;

      const header = document.createElement('header');
      header.id = 'tpAuthorizationLookupPopupHeader';
      const icon = document.createElement('span');
      icon.id = 'tpAuthorizationLookupPopupIcon';
      icon.setAttribute('aria-hidden', 'true');
      const heading = document.createElement('div');
      const title = document.createElement('strong');
      title.id = 'tpAuthorizationLookupPopupTitle';
      const subtitle = document.createElement('span');
      subtitle.id = 'tpAuthorizationLookupPopupSubtitle';
      heading.append(title, subtitle);
      const closeButton = document.createElement('button');
      closeButton.id = 'tpAuthorizationLookupPopupClose';
      closeButton.type = 'button';
      closeButton.textContent = '\u00d7';
      closeButton.setAttribute('aria-label', 'Luk autorisationsoplysninger');
      closeButton.addEventListener('click', () => closeAuthorizationLookupPopup(button, popup));
      header.append(icon, heading, closeButton);

      const details = document.createElement('dl');
      details.id = 'tpAuthorizationLookupDetails';
      details.hidden = true;

      const footer = document.createElement('footer');
      footer.id = 'tpAuthorizationLookupPopupFooter';
      const note = document.createElement('span');
      note.textContent = 'Tilsyn kontrolleres manuelt';
      const registerLink = document.createElement('a');
      registerLink.id = 'tpAuthorizationLookupRegisterLink';
      registerLink.target = '_blank';
      registerLink.rel = 'noopener noreferrer';
      registerLink.textContent = 'Åbn register \u2197';
      footer.append(note, registerLink);
      const candidates = document.createElement('div');
      candidates.id = 'tpAuthorizationCandidates';
      candidates.hidden = true;
      const search = document.createElement('form');
      search.id = 'tpAuthorizationSearch';
      search.hidden = true;
      const searchLabel = document.createElement('label');
      searchLabel.htmlFor = 'tpAuthorizationSearchName';
      searchLabel.textContent = 'Søgenavn (kun til dette opslag)';
      const searchRow = document.createElement('div');
      const searchInput = document.createElement('input');
      searchInput.id = 'tpAuthorizationSearchName';
      searchInput.type = 'text';
      searchInput.maxLength = 150;
      searchInput.autocomplete = 'off';
      const searchButton = document.createElement('button');
      searchButton.type = 'submit';
      searchButton.textContent = 'Søg';
      searchRow.append(searchInput, searchButton);
      search.append(searchLabel, searchRow);
      search.addEventListener('submit', event => {
        event.preventDefault();
        void runAuthorizationLookup(container, searchInput.value);
      });
      popup.append(header, details, candidates, search, footer);

      container.appendChild(button);
      select.insertAdjacentElement('afterend', container);
      document.body.appendChild(popup);

      document.addEventListener('pointerdown', event => {
        if (popup.hidden || popup.contains(event.target) || button.contains(event.target)) return;
        closeAuthorizationLookupPopup(button, popup);
      });
      document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !popup.hidden) closeAuthorizationLookupPopup(button, popup);
      });
      globalThis.addEventListener('resize', () => positionAuthorizationLookupPopup(button, popup));
      globalThis.addEventListener('scroll', () => positionAuthorizationLookupPopup(button, popup), true);
    };
    attach();
  }
  function annualAuthorizationId(value) {
    return typeof value === 'string' && /^[0-9BCDFGHJKLMNPQRSTVWXYZ]{5}$/.test(value);
  }

  // Labels are case-insensitive; IDs are not repaired, uppercased, or joined across fragments.
  function parseAnnualAuthorizationIds(comment) {
    if (comment === undefined || comment === null || comment === '') return {ids: [], status: 'missing'};
    const invalid = () => ({ids: [], status: 'invalid'});
    if (typeof comment !== 'string' || comment.length > 10000) return invalid();
    if (!comment.trim()) return {ids: [], status: 'missing'};
    if (/[<>\u2026]|\.{3}|[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(comment)) return invalid();
    const text = comment.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
    const exclusion = /\b(?:forkert|fejl\w*|ikke|ingen|nej|gammel\w*|gamle|tidligere|historisk\w*|erstattet|rettet|udg[a\u00e5]et|for[ae\u00e6]ldet|ugyldig\w*|wrong|old|previous|invalid|obsolete|not)\b/i;
    const labels = [...text.matchAll(/\bautorisations?[\s-]*(?:id\p{L}*|nummer|nr\.?)(?![\p{L}\p{N}])/giu)];
    if (!labels.length) return {ids: [], status: 'missing'};
    const found = [];
    for (const [index, label] of labels.entries()) {
      const start = text.lastIndexOf('\n', label.index - 1) + 1;
      if (text.slice(start, label.index).trim() || !/^autorisations[\s-]*(?:id|nummer|nr\.?)$/i.test(label[0])) return invalid();
      const afterLabel = label.index + label[0].length;
      const tail = text.slice(afterLabel);
      const value = /^[\t ]*(?::|-[\t ]+)[\t ]*(?:\n[\t ]*)?([^\n]*)/.exec(tail)
        || /^[\t ]*\n(?:[\t ]*\n)*[\t ]*([^\n]*)/.exec(tail);
      if (!value || !annualAuthorizationId(value[1].trim())) return invalid();
      // Unlabelled continuation belongs to this field; the next labelled field does not.
      const remainder = text.slice(afterLabel + value[0].length, labels[index + 1]?.index ?? text.length);
      for (const line of remainder.split('\n')) {
        if (/^[^:]+:/.test(line) || /^(?:FAGGRUPPE|AUTORISATIONSSTATUS|UDDANNELSESLAND\s*\(GRUNDUDDANNELSE\)|DATO FOR UDSTEDELSE AF AUTORISATION|SPECIALISERING)\s*$/i.test(line.trim())) break;
        if (exclusion.test(line) ||
          /^[\t ]*[a-z0-9]{5}[\t ]*$/i.test(line)) return invalid();
      }
      found.push(value[1].trim());
    }
    const ids = [...new Set(found)].sort();
    // ID warnings can live in an adjacent heading or a later note, outside the value field.
    const idReference = /\bautorisations?[\s-]*(?:id|nummer|nr\.?)\b|(?:^|[\s(])id\b|\b(?:dette|det|angivne|oplyste|ovenst[a\u00e5]ende)\s+nummer\b/i;
    const idHeading = /^(?:(?:forkert|tidligere|gammelt?|historisk|ugyldigt|for[ae\u00e6]ldet)\s+)*(?:id|nummer)\s*$/i;
    const literalIds = ids.map(id => new RegExp('(?:^|[^A-Z0-9])' + id + '(?![A-Z0-9])'));
    for (const line of text.split('\n')) {
      if (!exclusion.test(line)) continue;
      const separator = line.indexOf(':');
      const heading = separator < 0 ? '' : line.slice(0, separator).trim();
      const body = separator < 0 ? line : line.slice(separator + 1);
      if (idHeading.test(heading) || idReference.test(body) || literalIds.some(pattern => pattern.test(line))) return invalid();
    }
    return {ids, status: ids.length === 1 ? 'unique' : 'multiple'};
  }

  function annualProfessionCodes(text) {
    if (typeof text !== 'string' || text.length > 1000) return [];
    const codes = new Set();
    for (const part of text.toLocaleLowerCase('da').split(/[/,;|+\r\n]+/)) {
      if (/studerende|student|elev|under\s+uddannelse|\b(?:stud|ikke|tidligere)\b/.test(part)) continue;
      if (/(?:^|[^\p{L}\p{N}])(?:ssa|social\s*-?\s*og\s*sundhedsassistent)(?=$|[^\p{L}\p{N}])/u.test(part)) codes.add('5152');
      if (/(?:^|[^\p{L}\p{N}])(?:spl|sygeplejerske)(?=$|[^\p{L}\p{N}])/u.test(part)) codes.add('5166');
    }
    return [...codes].sort();
  }

  function annualAuthorizationError(input = false) {
    const error = new Error(input ? 'Invalid annual authorization input' : 'Invalid annual authorization response');
    error.code = input ? 'ANNUAL_AUTHORIZATION_INPUT' : 'ANNUAL_AUTHORIZATION_SCHEMA';
    return error;
  }

  // API dates are civil dates, sometimes serialized as ISO timestamps; do not shift timezones.
  function annualAuthorizationDate(value, optional = false) {
    if (optional && (value === undefined || value === null || value === '')) return '';
    if (typeof value !== 'string') return null;
    if (optional && /^0001-01-01(?:T00:00:00(?:\.0{1,7})?(?:Z|[+-]00:00)?)?$/.test(value)) return '';
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,7})?(?:Z|[+-](\d{2}):(\d{2}))?)?$/.exec(value);
    if (!match) return null;
    const [, yearText, monthText, dayText, hour = '00', minute = '00', second = '00', offsetHour = '00', offsetMinute = '00'] = match;
    const year = Number(yearText), month = Number(monthText), day = Number(dayText);
    if (year < 1800 || year > 2999 || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59 ||
      Number(offsetHour) > 14 || Number(offsetMinute) > 59 || (Number(offsetHour) === 14 && Number(offsetMinute) !== 0)) return null;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return `${yearText}-${monthText}-${dayText}`;
  }

  function annualAuthorizationText(value) {
    return typeof value === 'string' && value.length <= 300 && normalizeText(value) !== '' &&
      !/[\u0000-\u001f\u007f]/.test(value);
  }

  function annualAuthorizationNameComplete(value) {
    const text = normalizeText(value).normalize('NFC');
    if (!/^[\p{Script=Latin} '\u2019-]+$/u.test(text)) return false;
    const normalized = normalizeAuthorizationName(text);
    if (normalized !== text.toLocaleLowerCase('da').replace(/[ '\u2019-]+/g, ' ').trim()) return false;
    const words = normalized.split(' ');
    return words.length >= 2 && words.every(word => word.length >= 2);
  }

  function annualAuthorizationStoredNameMatch(profileName, registerName) {
    if (!annualAuthorizationNameComplete(profileName) || !annualAuthorizationNameComplete(registerName)) return false;
    // Split on whitespace first so a hyphenated first/last name stays one unit.
    const endpoints = value => {
      const words = normalizeText(value).normalize('NFC').split(/\s+/);
      if (words.length < 2) return [];
      return [normalizeAuthorizationName(words[0]),normalizeAuthorizationName(words[words.length-1])];
    };
    const left = endpoints(profileName), right = endpoints(registerName);
    return !!left[0] && !!left[1] && left[0] === right[0] && left[1] === right[1];
  }

  function annualAuthorizationObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) &&
      Object.prototype.toString.call(value) === '[object Object]';
  }

  function annualAuthorizationRecord(record, today) {
    const required = ['AuthorizationID', 'FirstName', 'LastName', 'BirthDate', 'ProfessionCode', 'AuthorizationValid'];
    if (!annualAuthorizationObject(record) || required.some(key => !Object.hasOwn(record, key))) throw annualAuthorizationError();
    if (!annualAuthorizationId(record.AuthorizationID) ||
      !annualAuthorizationText(record.FirstName) || !annualAuthorizationText(record.LastName) ||
      typeof record.ProfessionCode !== 'string' || !/^\d{4}$/.test(record.ProfessionCode) ||
      typeof record.AuthorizationValid !== 'boolean') throw annualAuthorizationError();
    const birthDate = annualAuthorizationDate(record.BirthDate);
    const authorizationDate = annualAuthorizationDate(record.AuthorizationDate, true);
    const begin = annualAuthorizationDate(record.TempAuthorizationBegin, true);
    const end = annualAuthorizationDate(record.TempAuthorizationEnd, true);
    if (birthDate === null || birthDate > today || authorizationDate === null || begin === null || end === null) throw annualAuthorizationError();
    return {
      AuthorizationID: record.AuthorizationID,
      FirstName: normalizeText(record.FirstName),
      LastName: normalizeText(record.LastName),
      BirthDate: birthDate,
      ProfessionCode: record.ProfessionCode,
      AuthorizationValid: record.AuthorizationValid,
      AuthorizationDate: authorizationDate,
      TempAuthorizationBegin: begin,
      TempAuthorizationEnd: end
    };
  }

  // status describes this candidate's validity, never identity approval or supervision coverage.
  function validateAnnualAuthorizationRecord(payload, expected, today) {
    if (typeof today !== 'string' || today.length !== 10 || annualAuthorizationDate(today) !== today) throw annualAuthorizationError(true);
    if (!annualAuthorizationObject(payload) || Object.keys(payload).length !== 1 ||
      !Object.hasOwn(payload, 'GetHealthProfessionalResult')) throw annualAuthorizationError();
    const record = annualAuthorizationRecord(payload.GetHealthProfessionalResult, today);
    const conflict = reason => ({identity: 'conflict', status: 'unknown', reason});
    if (!annualAuthorizationObject(expected) || !annualAuthorizationId(expected.authorizationId) ||
      !annualAuthorizationText(expected.name) || typeof expected.birthDate !== 'string' || expected.birthDate.length !== 10 ||
      annualAuthorizationDate(expected.birthDate) !== expected.birthDate || expected.birthDate > today ||
      !Array.isArray(expected.professionCodes) || !expected.professionCodes.length ||
      expected.professionCodes.some(code => code !== '5152' && code !== '5166')) return conflict('invalid-expected');
    if (record.AuthorizationID !== expected.authorizationId) return conflict('id-mismatch');
    if (record.BirthDate !== expected.birthDate) return conflict('birth-date-mismatch');
    if (!expected.professionCodes.includes(record.ProfessionCode)) return conflict('profession-mismatch');
    const returnedName = `${record.FirstName} ${record.LastName}`;
    const exactName = annualAuthorizationNameComplete(expected.name) && annualAuthorizationNameComplete(returnedName) &&
      normalizeAuthorizationName(returnedName) === normalizeAuthorizationName(expected.name);
    const identity = exactName ? 'exact' : 'name-difference';
    const begin = record.TempAuthorizationBegin, end = record.TempAuthorizationEnd;
    let status, reason = exactName ? '' : 'name-difference';
    if (begin && end && begin > end) {
      status = 'unknown';
      reason = 'period-conflict';
    } else if (!record.AuthorizationValid) status = 'invalid';
    else if ((end && end < today) || (begin && begin > today) || (record.AuthorizationDate && record.AuthorizationDate > today)) {
      status = 'unknown';
      reason = 'validity-date-conflict';
    } else status = begin || end ? 'temporary' : 'valid';
    return {record, identity, status, ...(reason ? {reason} : {})};
  }
  function annualSourceError(code) {
    const error = new Error(code);
    error.code = code;
    return error;
  }

  function annualSourceOne(doc, selector) {
    const nodes = doc.querySelectorAll(selector);
    if (nodes.length !== 1) throw new Error('ANNUAL_SOURCE_SCHEMA');
    return nodes[0];
  }

  function annualSourceText(value) {
    return normalizeText(value).normalize('NFC');
  }

  function annualSourceHidden(node) {
    for (let current = node; current?.nodeType === 1; current = current.parentElement) {
      if (current.hidden || current.getAttribute('aria-hidden') === 'true' ||
          /^(?:none)$/i.test(current.style?.display) || /^(?:hidden|collapse)$/i.test(current.style?.visibility)) return true;
      const view = current.ownerDocument.defaultView;
      if (view && current.isConnected) {
        const style = view.getComputedStyle(current);
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return true;
      }
    }
    return false;
  }

  function annualAccountIdentity(doc = document) {
    try {
      const link = annualSourceOne(doc, 'a[href="index.php?page=showmy_settings"]');
      if (!link.parentElement || annualSourceHidden(link)) return '';
      const parent = link.parentElement;
      if (doc.defaultView && parent.isConnected) return annualSourceText(parent.innerText);
      const copy = parent.cloneNode(true);
      for (const node of copy.querySelectorAll('*')) {
        if (/^(?:SCRIPT|STYLE|TEMPLATE)$/.test(node.tagName) || annualSourceHidden(node)) node.remove();
        else if (node.tagName === 'BR') node.replaceWith(' ');
      }
      return annualSourceText(copy.textContent);
    } catch (_) { return ''; }
  }

  function annualSourceListSelection(doc) {
    const form = annualSourceOne(doc, 'form#vikarsearchform');
    if (form.closest('[aria-busy="true" i]')) throw new Error('ANNUAL_SOURCE_SCHEMA');
    const select = annualSourceOne(doc, 'select#misc_22[name="misc_22"]');
    const selected = Array.from(select.selectedOptions);
    if (select.form !== form || select.matches(':disabled') || select.multiple || selected.length !== 1 ||
        selected[0].disabled || selected[0].parentElement.disabled || !annualSourceText(select.value) ||
        Array.from(select.options).filter(option => option.value === select.value).length !== 1) {
      throw new Error('ANNUAL_SOURCE_SCHEMA');
    }
    const label = annualSourceText(selected[0].label);
    if (!label) throw new Error('ANNUAL_SOURCE_SCHEMA');
    return { form, value: select.value, label };
  }

  function annualListFingerprint(doc = document) {
    try {
      const { form } = annualSourceListSelection(doc);
      const pairs = [];
      // Read successful controls without dispatching the native FormData event.
      for (const field of form.elements) {
        if (!field.name || field.matches(':disabled') || /^tp/i.test(field.name) || field.closest('[id^="tp" i]') ||
            !/^(?:INPUT|SELECT|TEXTAREA)$/.test(field.tagName) ||
            /^(?:submit|reset|button|image)$/i.test(field.type) ||
            (/^(?:checkbox|radio)$/i.test(field.type) && !field.checked)) continue;
        if (/cpr|password|token|secret/i.test(field.name) || field.type === 'password' || field.type === 'file') {
          throw new Error('ANNUAL_SOURCE_SCHEMA');
        }
        const values = field.tagName === 'SELECT'
          ? Array.from(field.selectedOptions).filter(option => !option.disabled && !option.parentElement.disabled).map(option => option.value)
          : [field.value];
        for (const value of values) pairs.push([field.name, value]);
      }
      pairs.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
      return JSON.stringify(pairs);
    } catch (_) { throw annualSourceError('ANNUAL_LIST_SOURCE_INVALID'); }
  }

  function annualSourceLabel(value) {
    return annualSourceText(value).toLocaleLowerCase('da').replace(/[^\p{L}\p{N}]/gu, '');
  }

  function readAnnualListScope(doc = document) {
    try {
      const selection = annualSourceListSelection(doc);
      return { fingerprint: annualListFingerprint(doc), listValue: selection.value, listLabel: selection.label };
    } catch (_) { throw annualSourceError('ANNUAL_LIST_SOURCE_INVALID'); }
  }

  function annualSourceWorkerLink(href) {
    if (!/^(?:\?|(?:\.\/)?index\.php\?)/.test(href)) throw new Error('ANNUAL_SOURCE_SCHEMA');
    const url = new URL(href, 'https://annual.invalid/index.php');
    const id = url.searchParams.get('vikar_id');
    if (url.searchParams.getAll('page').length !== 1 || url.searchParams.get('page') !== 'showvikaroplysninger' ||
        url.searchParams.getAll('vikar_id').length !== 1 || !/^[1-9]\d*$/.test(id || '')) throw new Error('ANNUAL_SOURCE_SCHEMA');
    return id;
  }

  function readAnnualListSnapshot(doc = document) {
    try {
      const selection = annualSourceListSelection(doc);
      const fingerprint = annualListFingerprint(doc);
      const count = annualSourceText(annualSourceOne(doc, '#resultatcnt').textContent);
      if (!/^(?:0|[1-9]\d*)$/.test(count) || !Number.isSafeInteger(Number(count))) throw new Error('ANNUAL_SOURCE_SCHEMA');
      const expected = ['', '', 'navn', 'vikarnr', 'postnummerby', 'telefon', 'email', 'uddannelse', 'aktiv', 'valgt'];
      const tables = Array.from(doc.querySelectorAll('table')).filter(table => {
        const cells = Array.from(table.rows[0]?.cells || []);
        return cells.length === expected.length && cells.every((cell, i) =>
          cell.rowSpan === 1 && cell.colSpan === (i === 2 ? 2 : 1) && annualSourceLabel(cell.textContent) === expected[i]);
      });
      if (tables.length !== 1 || tables[0].querySelector('table') || tables[0].closest('[aria-busy="true" i]')) {
        throw new Error('ANNUAL_SOURCE_SCHEMA');
      }
      const rows = new Map(), numbers = new Set();
      for (const tr of Array.from(tables[0].rows).slice(1)) {
        const cells = Array.from(tr.cells);
        if (cells.length !== 11 || cells.some(cell => cell.colSpan !== 1 || cell.rowSpan !== 1)) throw new Error('ANNUAL_SOURCE_SCHEMA');
        // Native rows repeat profile shortcuts and may include an inert "more" link.
        const links = Array.from(cells[2].querySelectorAll('a[href]')).filter(link => link.getAttribute('href') !== '#');
        if (!links.length) throw new Error('ANNUAL_SOURCE_SCHEMA');
        const id = annualSourceWorkerLink(links[0].getAttribute('href'));
        if (links.some(link => annualSourceWorkerLink(link.getAttribute('href')) !== id)) throw new Error('ANNUAL_SOURCE_SCHEMA');
        for (const link of tr.querySelectorAll('a[href]')) {
          const href = link.getAttribute('href');
          if (/vikar_id|showvikaroplysninger/.test(href) && annualSourceWorkerLink(href) !== id) throw new Error('ANNUAL_SOURCE_SCHEMA');
        }
        const number = annualSourceText(cells[4].textContent);
        const name = annualSourceText(cells[3].textContent);
        const profession = annualSourceText(cells[8].textContent);
        const activeText = annualSourceText(cells[9].textContent).toLocaleLowerCase('da');
        if (!/^[1-9]\d*$/.test(number) || !name || !profession || !['ja', 'nej'].includes(activeText)) throw new Error('ANNUAL_SOURCE_SCHEMA');
        const record = { id, number, name, profession, professionCodes: annualProfessionCodes(profession), active: activeText === 'ja' };
        const semantic = JSON.stringify({ ...record, name: normalizeAuthorizationName(name), profession: profession.toLocaleLowerCase('da') });
        if (rows.has(id)) {
          const previous = rows.get(id);
          if (!annualAuthorizationNameComplete(name) || !annualAuthorizationNameComplete(previous.record.name) ||
              previous.semantic !== semantic) throw new Error('ANNUAL_SOURCE_SCHEMA');
        } else {
          if (numbers.has(number)) throw new Error('ANNUAL_SOURCE_SCHEMA');
          rows.set(id, { record, semantic });
          numbers.add(number);
        }
      }
      if (rows.size !== Number(count)) throw new Error('ANNUAL_SOURCE_SCHEMA');
      return { fingerprint, listValue: selection.value, listLabel: selection.label,
        rows: Array.from(rows.values(), item => item.record), total: Number(count) };
    } catch (_) { throw annualSourceError('ANNUAL_LIST_SOURCE_INVALID'); }
  }

  function readAnnualListResponse(html, scope) {
    try {
      if (typeof html !== 'string' || html.length > 2000000 || !scope ||
          typeof scope.listValue !== 'string' || !annualSourceText(scope.listValue) ||
          typeof scope.listLabel !== 'string' || !annualSourceText(scope.listLabel) ||
          typeof scope.fingerprint !== 'string' || scope.fingerprint.length > 16000) throw new Error('ANNUAL_SOURCE_SCHEMA');
      const pairs = JSON.parse(scope.fingerprint);
      if (!Array.isArray(pairs) || pairs.length > 1000 || pairs.some(pair => !Array.isArray(pair) || pair.length !== 2 ||
          pair.some(value => typeof value !== 'string') || !pair[0])) throw new Error('ANNUAL_SOURCE_SCHEMA');
      const listPairs = pairs.filter(pair => pair[0] === 'misc_22');
      if (listPairs.length !== 1 || listPairs[0][1] !== scope.listValue) throw new Error('ANNUAL_SOURCE_SCHEMA');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const scripts = doc.querySelectorAll('script'), tables = doc.querySelectorAll('table');
      if (scripts.length !== 1 || scripts[0].hasAttribute('src') ||
          (scripts[0].type && !/^(?:text|application)\/javascript$/i.test(scripts[0].type)) ||
          tables.length !== 1 ||
          doc.querySelector('form, #misc_22, #resultatcnt')) throw new Error('ANNUAL_SOURCE_SCHEMA');
      // This is a fixed completion marker, never JavaScript to execute.
      const marker = scripts[0].textContent.match(/^\s*newoffset\s*=\s*0\s*;\s*remaining\s*=\s*0\s*;\s*jQuery\(\s*(['"])#resultatcnt\1\s*\)\s*\.html\(\s*(0|[1-9]\d*)\s*\)\s*;\s*update_selects\(\s*\)\s*;\s*activate_vikarstatus\(\s*\)\s*;\s*$/);
      if (!marker || !Number.isSafeInteger(Number(marker[2]))) throw new Error('ANNUAL_SOURCE_SCHEMA');
      if (Number(marker[2]) > 300) throw annualSourceError('TP_ANNUAL_LIMIT');
      if (tables[0].rows.length > 301) throw new Error('ANNUAL_SOURCE_SCHEMA');
      scripts[0].remove();
      // Reconstruct only detached parsing context; transport must send these same pairs.
      const form = doc.createElement('form');
      form.id = 'vikarsearchform';
      for (const [name, value] of pairs) {
        const field = doc.createElement(name === 'misc_22' ? 'select' : 'input');
        field.name = name;
        if (name === 'misc_22') {
          field.id = 'misc_22';
          const option = doc.createElement('option');
          option.value = value;
          option.textContent = scope.listLabel;
          option.selected = true;
          field.appendChild(option);
        } else { field.type = 'hidden'; field.value = value; }
        form.appendChild(field);
      }
      const count = doc.createElement('span');
      count.id = 'resultatcnt';
      count.textContent = marker[2];
      doc.body.append(form, count);
      const actual = readAnnualListSnapshot(doc);
      if (actual.fingerprint !== scope.fingerprint || actual.listValue !== scope.listValue ||
          actual.listLabel !== scope.listLabel) {
        throw new Error('ANNUAL_SOURCE_SCHEMA');
      }
      return actual;
    } catch (error) {
      if (error.code === 'TP_ANNUAL_LIMIT') throw error;
      throw annualSourceError('ANNUAL_LIST_RESPONSE_INVALID');
    }
  }

  function readAnnualProfileHTML(html, row, listValue, account, allowEmptyList = false) {
    let profile;
    try {
      if (typeof html !== 'string' || !annualSourceText(account) || typeof listValue !== 'string' || (!listValue && !allowEmptyList)) throw new Error('ANNUAL_SOURCE_SCHEMA');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      if (annualAccountIdentity(doc) !== annualSourceText(account)) throw new Error('ANNUAL_SOURCE_SCHEMA');
      const number = annualSourceText(annualSourceOne(doc, '#vikar_nr').value);
      const name = annualSourceText(annualSourceOne(doc, '#navn').value);
      const selectedList = annualSourceOne(doc, '#misc_text_typer-22').value;
      if (!number || number !== row.number || !annualAuthorizationNameComplete(name) || !annualAuthorizationNameComplete(row.name) ||
          normalizeAuthorizationName(name) !== normalizeAuthorizationName(row.name) ||
          selectedList !== listValue) throw new Error('ANNUAL_SOURCE_SCHEMA');
      // Nested notifications also contain h1 elements; only the profile header identifies its professions.
      const professionCodes = annualProfessionCodes(annualSourceOne(doc,
        '#themaincontent > h1, #themaincontent > .contentpadding > h1').textContent);
      if (!professionCodes.length || !Array.isArray(row.professionCodes) ||
          JSON.stringify(professionCodes) !== JSON.stringify([...row.professionCodes].sort())) throw new Error('ANNUAL_SOURCE_SCHEMA');
      const birthDate = parseCprBirthDate(annualSourceOne(doc, '#cpr_nr').value);
      profile = { name, birthDate, professionCodes };
    } catch (_) { throw annualSourceError('ANNUAL_PROFILE_SOURCE_INVALID'); }
    if (!profile.birthDate) throw annualSourceError('ANNUAL_PROFILE_IDENTITY_INCOMPLETE');
    return profile;
  }

  function parseAnnualCertificateHTML(html, workerId, withComment = false) {
    try {
      if (typeof html !== 'string' || !/^[1-9]\d*$/.test(String(workerId || ''))) throw new Error('ANNUAL_SOURCE_SCHEMA');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const headings = Array.from(doc.querySelectorAll('[id^="kursus_td_name_"]'));
      if (!headings.length) throw new Error('ANNUAL_SOURCE_SCHEMA');
      const matches = [], courses = new Set();
      for (const heading of headings) {
        const course = heading.id.match(/^kursus_td_name_([1-9]\d*)$/)?.[1];
        const title = annualSourceLabel(heading.textContent);
        if (!course || !title || courses.has(course)) throw new Error('ANNUAL_SOURCE_SCHEMA');
        courses.add(course);
        const courseRow = annualSourceOne(doc, '#kursusrow_' + course);
        const dateName = 'datefrom_' + course + '_' + workerId;
        const dateSelector = '[name="' + dateName + '"], [id="' + dateName + '"]';
        const date = annualSourceOne(courseRow, dateSelector);
        const dateBindings = courseRow.querySelectorAll('input[name^="datefrom_"], input[id^="datefrom_"]');
        if (date.tagName !== 'INPUT' || date.closest('[id^="kursusrow_"]') !== courseRow || dateBindings.length !== 1 ||
            doc.querySelectorAll(dateSelector).length !== 1 ||
            [date.id, date.name].some(value => value.startsWith('datefrom_') && value !== dateName)) {
          throw new Error('ANNUAL_SOURCE_SCHEMA');
        }
        if (title === 'autorisationsbeviskunssaogspl') matches.push({ course, courseRow });
        else if (title.includes('autorisationsbevis')) throw new Error('ANNUAL_SOURCE_SCHEMA');
      }
      if (matches.length > 1) throw new Error('ANNUAL_SOURCE_SCHEMA');
      if (!matches.length) return { ids: [], status: 'missing', ...(withComment ? {courseId:'',comment:''} : {}) };
      const { course, courseRow } = matches[0];
      const textarea = annualSourceOne(courseRow, 'textarea');
      const handler = textarea.getAttribute('onkeyup') || '';
      const binding = handler.match(/^\s*saveKursusText\(\s*this\.value\s*,\s*(['"]?)([1-9]\d*)\1\s*,\s*(['"]?)([1-9]\d*)\3\s*\)\s*;?\s*$/);
      if (!binding || binding[2] !== String(workerId) || binding[4] !== course) throw new Error('ANNUAL_SOURCE_SCHEMA');
      return {...parseAnnualAuthorizationIds(textarea.value), ...(withComment ? {courseId:course,comment:textarea.value} : {})};
    } catch (_) { throw annualSourceError('ANNUAL_CERTIFICATE_SOURCE_INVALID'); }
  }
  function annualSupervisionObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function annualSupervisionPlain(value, maxLength = 256) {
    return typeof value === 'string' && value.length <= maxLength
      && !/[<>\u0000-\u001f\u007f]/.test(value) && normalizeText(value) !== '';
  }

  function annualSupervisionGuid(value) {
    return typeof value === 'string'
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
      && value !== '00000000-0000-0000-0000-000000000000' ? value.toLowerCase() : null;
  }

  function annualSupervisionName(first, last) {
    return annualSupervisionPlain(first) && annualSupervisionPlain(last)
      && annualAuthorizationNameComplete(first + ' ' + last)
      ? normalizeAuthorizationName(first + ' ' + last) : null;
  }

  // Public detail pages wrap names in Key/Value; direct API/search names remain strings.
  function annualSupervisionDetailName(value) {
    return annualSupervisionObject(value) ? value.Value : value;
  }

  function annualSupervisionDate(value) {
    if (typeof value !== 'string' || !/^\d{2}\.\d{2}\.\d{4}$/.test(value)) return null;
    const [day, month, year] = value.split('.');
    const iso = year + '-' + month + '-' + day;
    return isMeaningfulAuthorizationDate(iso) ? iso : null;
  }

  function annualSupervisionVerified(record) {
    if (!annualSupervisionObject(record)
        || typeof record.AuthorizationID !== 'string' || !/^[a-z0-9-]{1,64}$/i.test(record.AuthorizationID)
        || typeof record.AuthorizationValid !== 'boolean'
        || typeof record.BirthDate !== 'string' || !isMeaningfulAuthorizationDate(record.BirthDate)) return null;
    const name = annualSupervisionName(record.FirstName, record.LastName);
    const professions = { '5152': 'Social- og sundhedsassistent', '5166': 'Sygeplejerske' };
    const profession = typeof record.ProfessionCode === 'string' && Object.hasOwn(professions, record.ProfessionCode)
      ? professions[record.ProfessionCode] : null;
    if (!name || !profession) return null;
    if (record.ProfessionCodeName !== undefined
        && !annualSupervisionProfession(record.ProfessionCodeName, normalizeAuthorizationName(profession))) return null;
    return { id: record.AuthorizationID, name, date: record.BirthDate.slice(0, 10),
      profession: normalizeAuthorizationName(profession), valid: record.AuthorizationValid };
  }

  function annualSupervisionProfession(value, expected) {
    return annualSupervisionPlain(value) && normalizeAuthorizationName(value) === expected;
  }

  // verifiedRecord must be the independent, identity-checked direct API record.
  function parseAnnualRegisterSearch(payload, verifiedRecord) {
    const expected = annualSupervisionVerified(verifiedRecord);
    if (!expected || !annualSupervisionObject(payload) || payload.totalCount !== 1
        || payload.redirectToSingle !== true || !Array.isArray(payload.items) || payload.items.length !== 1) return null;
    const item = payload.items[0];
    if (!annualSupervisionObject(item) || annualSupervisionName(item.column1, item.column2) !== expected.name
        || annualSupervisionDate(item.column3) !== expected.date
        || !annualSupervisionProfession(item.column4, expected.profession)
        || !annualSupervisionObject(item.authorizationStatusObject)
        || item.authorizationStatusObject.isValid !== expected.valid) return null;
    return annualSupervisionGuid(item.id);
  }

  function annualSupervisionDisplayText(value, maxLength) {
    if (typeof value !== 'string' || value.length > maxLength) return null;
    const doc = new DOMParser().parseFromString(value, 'text/html');
    doc.querySelectorAll('script,style,template,noscript,iframe,object,embed,svg,math,link,meta,base,img,input')
      .forEach(node => node.remove());
    doc.querySelectorAll('p,div,li,br,hr,tr,td,th,h1,h2,h3,h4,h5,h6')
      .forEach(node => node.appendChild(doc.createTextNode(' ')));
    const text = normalizeText(doc.body.textContent.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ''));
    return text || null;
  }

  // items are plain text for textContent, never HTML. Unknown can retain validated findings.
  function parseAnnualSupervisionHTML(html, guid, verifiedRecord) {
    const unknown = { status: 'unknown', items: [] };
    const expected = annualSupervisionVerified(verifiedRecord), expectedGuid = annualSupervisionGuid(guid);
    if (!expected || !expectedGuid || typeof html !== 'string' || html.length > 2000000) return unknown;
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const nodes = doc.querySelectorAll('stps-personal');
      if (nodes.length !== 1 || !nodes[0].hasAttribute(':person')) return unknown;
      const person = JSON.parse(nodes[0].getAttribute(':person'));
      if (!annualSupervisionObject(person) || annualSupervisionGuid(person.ContactId) !== expectedGuid
          || annualSupervisionName(annualSupervisionDetailName(person.FirstName), annualSupervisionDetailName(person.LastName)) !== expected.name
          || !annualSupervisionPlain(person.FullName)
          || !annualAuthorizationNameComplete(person.FullName)
          || normalizeAuthorizationName(person.FullName) !== expected.name
          || !annualSupervisionObject(person.Birthdate)
          || annualSupervisionDate(person.Birthdate.Value) !== expected.date
          || !Array.isArray(person.Authorizations) || person.Authorizations.length > 100) return unknown;
      const matches = [];
      for (const authorization of person.Authorizations) {
        if (!annualSupervisionObject(authorization) || !annualSupervisionObject(authorization.AuthorizationId)
            || !annualSupervisionPlain(authorization.AuthorizationId.Value, 64)) return unknown;
        if (authorization.AuthorizationId.Value === expected.id) matches.push(authorization);
      }
      if (matches.length !== 1) return unknown;
      const authorization = matches[0];
      if (!annualSupervisionObject(authorization.Profession)
          || !annualSupervisionProfession(authorization.Profession.Value, expected.profession)
          || !annualSupervisionObject(authorization.AuthorizationStatus)
          || authorization.AuthorizationStatus.IsValid !== expected.valid
          || !Array.isArray(authorization.Sanction) || authorization.Sanction.length > 100) return unknown;
      if (authorization.Sanction.length === 0) return { status: 'none-published', items: [] };
      // Keep validated findings visible even if another entry has an unknown shape.
      const items = [];
      let incomplete = false;
      for (const entry of authorization.Sanction) {
        if (!annualSupervisionObject(entry) || typeof entry.IsWarning !== 'boolean') {
          incomplete = true;
          continue;
        }
        const title = annualSupervisionDisplayText(entry.Title, 2000);
        const text = annualSupervisionDisplayText(entry.Text, 20000);
        if (!title || !text) { incomplete = true; continue; }
        items.push({ title, text, isWarning: entry.IsWarning });
      }
      return { status: incomplete ? 'unknown' : 'published', items };
    } catch (_) {
      return unknown;
    }
  }
  function annualTransportSupported() {
    if (typeof GM_info !== 'object' || GM_info.scriptHandler !== 'Tampermonkey') return false;
    const match = String(GM_info.version || '').match(/^(\d+)\.(\d+)(?:\.|$)/);
    return !!match && (Number(match[1]) > 5 || Number(match[1]) === 5 && Number(match[2]) >= 4);
  }

  function annualPublicPressureError(response, expectedUrl) {
    const error = new Error('TP_ANNUAL_HTTP');
    if (![429,503].includes(response.status) || response.finalUrl !== expectedUrl) return error;
    error.status = response.status;
    error.retryAfterMs = 5000;
    const headers = typeof response.responseHeaders === 'string' ? response.responseHeaders : '';
    if (headers.length > 64000) { error.retryAfterMs = 30001; return error; }
    const values = name => headers.split(/\r?\n/).filter(line => line.toLowerCase().startsWith(name + ':')).map(line => line.slice(name.length + 1).trim());
    const retry = values('retry-after');
    if (retry.length > 1) { error.retryAfterMs = 30001; return error; }
    if (!retry.length) return error;
    let delay;
    if (/^\d+$/.test(retry[0])) delay = Math.min(Number.MAX_SAFE_INTEGER, Number(retry[0]) * 1000);
    else {
      const httpDate = value => {
        if (typeof value !== 'string' || !/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) return NaN;
        const time = Date.parse(value);
        return Number.isFinite(time) && new Date(time).toUTCString() === value ? time : NaN;
      };
      const until = httpDate(retry[0]), dates = values('date');
      const serverDate = dates.length === 1 ? httpDate(dates[0]) : NaN;
      // A fast local clock must not shorten the server's requested cooldown.
      delay = Math.max(until - Date.now(), Number.isFinite(serverDate) ? until - serverDate : 0);
    }
    if (Number.isFinite(delay)) error.retryAfterMs = Math.max(5000, Math.ceil(delay));
    return error;
  }

  async function annualAuthorizationRequest(kind, key, signal) {
    if (signal.aborted) throw new Error('TP_ANNUAL_STOP');
    let url, body, method = 'GET', external = false, json = false;
    if (kind === 'list') {
      let pairs;
      try { pairs = typeof key === 'string' && key.length <= 16000 ? JSON.parse(key) : null; } catch (_) {}
      if (!Array.isArray(pairs) || !pairs.length || pairs.length > 300 || pairs.some(pair =>
        !Array.isArray(pair) || pair.length !== 2 || pair.some(value => typeof value !== 'string') ||
        !/^[a-zA-Z0-9_\[\]-]{1,100}$/.test(pair[0]) || pair[1].length > 1000 ||
        /cpr|password|token|secret/i.test(pair[0]) || /^(page|ajax|offset|showheader|all|printlist|ids)$/i.test(pair[0])) ||
        pairs.filter(pair => pair[0] === 'misc_22' && pair[1].trim()).length !== 1) throw new Error('TP_ANNUAL_TARGET');
      url = location.origin + '/index.php'; method = 'POST';
      const params = new URLSearchParams(pairs);
      for (const [name,value] of Object.entries({page:'vikarlist_get',ajax:'true',offset:'0',showheader:'true',all:'1'})) params.set(name,value);
      body = params.toString();
    } else if (['profile','certificate'].includes(kind) && /^[1-9]\d{0,8}$/.test(key)) {
      url = location.origin + '/index.php';
      if (kind === 'profile') url += '?page=showvikaroplysninger&vikar_id=' + key;
      else {
        method = 'POST';
        body = new URLSearchParams({page:'vikar_settings_get_kurser',ajax:'true',vikar_id:key,faguddannelser_id:'0'}).toString();
      }
    } else if (kind === 'save-certificate' && key && /^[1-9]\d{0,8}$/.test(key.workerId) &&
      /^[1-9]\d{0,8}$/.test(key.courseId) && typeof key.comment === 'string' && key.comment.length <= 10000) {
      url = location.origin + '/index.php'; method = 'POST';
      body = new URLSearchParams({page:'save_vikar_kursus_text',ajax:'true',vikar_id:key.workerId,kursus_id:key.courseId,kursus_text:key.comment}).toString();
    } else if (kind === 'candidates' && key && typeof key.birthDate === 'string' && key.birthDate.length === 10 &&
      annualAuthorizationDate(key.birthDate) === key.birthDate && key.birthDate <= formatIsoDate() && ['5152','5166'].includes(key.professionCode)) {
      external = true; json = true;
      url = buildAuthorizationLookupURL({name:'',birthDate:key.birthDate,professionCode:key.professionCode});
    } else if (['register','search'].includes(kind) && /^[0-9BCDFGHJKLMNPQRSTVWXYZ]{5}$/.test(key)) {
      external = true; json = true;
      if (kind === 'register') url = 'https://autregwebservice.stps.dk/api/AutReg/GetHealthProfessional?AuthorizationID=' + key;
      else {
        url = 'https://autregweb.stps.dk/api/search/GetSearchResults'; method = 'POST';
        body = JSON.stringify({Category:'Sundhedsperson',Page:0,PageSize:5,Query:'?quickSearch=' + key,Language:'da'});
      }
    } else if (kind === 'detail' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key)) {
      external = true; url = 'https://autregweb.stps.dk/da/personal?id=' + key;
    } else throw new Error('TP_ANNUAL_TARGET');

    const checked = (text, finalUrl) => {
      if (signal.aborted) throw new Error('TP_ANNUAL_STOP');
      if (typeof text !== 'string' || text.length > 3000000) throw new Error('TP_ANNUAL_RESPONSE');
      if (typeof finalUrl !== 'string' || !finalUrl || new URL(finalUrl).href !== new URL(url).href) throw new Error('TP_ANNUAL_REDIRECT');
      if (!json) return text;
      try { return JSON.parse(text); } catch (_) { throw new Error('TP_ANNUAL_JSON'); }
    };
    if (external && !annualTransportSupported()) throw new Error('TP_ANNUAL_TRANSPORT_UNSUPPORTED');
    if (external) return new Promise((resolve,reject) => {
      let transport, finished = false;
      const finish = (error,value) => {
        if (finished) return;
        finished = true; clearTimeout(timer); signal.removeEventListener('abort',abort);
        if (error) reject(typeof error === 'string' ? new Error(error) : error); else resolve(value);
      };
      const abort = () => { finish('TP_ANNUAL_STOP'); transport?.abort(); };
      const timer = setTimeout(() => { finish('TP_ANNUAL_TIMEOUT'); transport?.abort(); }, 20000);
      signal.addEventListener('abort',abort,{once:true});
      try {
        transport = GM_xmlhttpRequest({method,url,data:body,anonymous:true,fetch:true,redirect:'error',timeout:20000,
          headers:{Accept:json ? 'application/json' : 'text/html',...(body ? {'Content-Type':'application/json'} : {})},
          onload:response => {
            if (response.status !== 200) { finish(annualPublicPressureError(response,url)); return; }
            try { finish(null,checked(response.responseText,response.finalUrl)); }
            catch (_) { finish('TP_ANNUAL_RESPONSE'); }
          },
          onerror:() => finish('TP_ANNUAL_NETWORK'), ontimeout:() => finish('TP_ANNUAL_TIMEOUT'),
          onabort:() => finish('TP_ANNUAL_STOP')
        });
      } catch (_) { finish('TP_ANNUAL_NETWORK'); }
    });
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort',abort,{once:true});
    let timer;
    try {
      return await Promise.race([
        new Promise((_,reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('TP_ANNUAL_TIMEOUT')); },20000); }),
        (async () => {
          const response = await fetch(url,{method,body,credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal,
            headers:body ? {'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8'} : {}});
          if (!response.ok) throw new Error('TP_ANNUAL_HTTP');
          return checked(await response.text(),response.url);
        })()
      ]);
    } finally { clearTimeout(timer); signal.removeEventListener('abort',abort); }
  }

  function splitAnnualConfirmation(comment) {
    if (typeof comment !== 'string' || comment.length > 10000) throw new Error('TP_ANNUAL_NOTE');
    const note = splitAuthorizationCheckedNote(comment);
    comment = note.base;
    if (!comment.includes('TP-AUTH-LINK')) return {base:comment,link:null};
    const match = /\n\n\[TP-AUTH-LINK v([12])\]\n([^]*?)\n\[\/TP-AUTH-LINK\]$/.exec(comment);
    if (!match || (comment.match(/TP-AUTH-LINK/g) || []).length !== 2) throw new Error('TP_ANNUAL_NOTE');
    let link;
    if (match[1] === '1') link = JSON.parse(match[2]);
    else {
      const lines = match[2].split('\n');
      const value = (index,label) => { if (!lines[index]?.startsWith(label)) throw new Error('TP_ANNUAL_NOTE'); return lines[index].slice(label.length); };
      if (lines.length !== 6) throw new Error('TP_ANNUAL_NOTE');
      const reference = value(5,'Kontrolreference: ').split(' ');
      if (reference.length !== 2) throw new Error('TP_ANNUAL_NOTE');
      const profession = value(2,'Faggruppe: ');
      link = {registerName:lines[0],authorizationId:value(1,'Autorisationsnummer: '),
        professionCode:profession === 'Social- og sundhedsassistent' ? '5152' : profession === 'Sygeplejerske' ? '5166' : '',
        confirmedAt:reference[0],confirmedBy:value(4,'Bekræftet af: '),contextHash:reference[1]};
      if (value(3,'Personkobling bekræftet: ') !== authorizationNoteTime(link.confirmedAt)) throw new Error('TP_ANNUAL_NOTE');
    }
    if (!annualAuthorizationObject(link)) throw new Error('TP_ANNUAL_NOTE');
    return {base:comment.slice(0,match.index),link,version:Number(match[1])};
  }

  async function annualConfirmationHash(text) {
    const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
    return Array.from(new Uint8Array(hash),byte => byte.toString(16).padStart(2,'0')).join('');
  }

  async function readAnnualConfirmation(comment,row,profile,courseId,today) {
    try {
      let {base,link,version} = splitAnnualConfirmation(comment);
      if (!link) return {status:'absent'};
      if (version === 2) link = {workerId:row.id,workerNumber:row.number,courseId,profileName:profile.name,...link};
      const keys = ['workerId','workerNumber','courseId','profileName','authorizationId','registerName','professionCode','confirmedAt','confirmedBy','contextHash'];
      if (Object.keys(link).length !== keys.length || keys.some(key => typeof link[key] !== 'string') ||
        link.workerId !== row.id || link.workerNumber !== row.number || link.courseId !== courseId ||
        link.profileName !== profile.name || profile.professionCodes.length !== 1 || link.professionCode !== profile.professionCodes[0] ||
        !annualAuthorizationId(link.authorizationId) || !annualAuthorizationNameComplete(link.registerName) ||
        !annualAuthorizationText(link.confirmedBy) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(link.confirmedAt) ||
        !Number.isFinite(Date.parse(link.confirmedAt)) || new Date(link.confirmedAt).toISOString() !== link.confirmedAt ||
        link.confirmedAt.slice(0,10) > today || link.contextHash !== await annualConfirmationHash(version === 2 ? annualConfirmationContext(base,link) : base)) return {status:'invalid'};
      return {status:'valid',link};
    } catch (_) { return {status:'invalid'}; }
  }

  function annualConfirmationContext(base,link) {
    return JSON.stringify([base,link.workerId,link.workerNumber,link.courseId,link.profileName,
      link.authorizationId,link.registerName,link.professionCode,link.confirmedAt,link.confirmedBy]);
  }

  async function readableAnnualConfirmation(base,link) {
    const reference = await annualConfirmationHash(annualConfirmationContext(base,link));
    return base+'\n\n[TP-AUTH-LINK v2]\n'+[
      link.registerName,'Autorisationsnummer: '+link.authorizationId,
      'Faggruppe: '+(link.professionCode === '5152' ? 'Social- og sundhedsassistent' : 'Sygeplejerske'),
      'Personkobling bekræftet: '+authorizationNoteTime(link.confirmedAt),'Bekræftet af: '+link.confirmedBy,
      'Kontrolreference: '+link.confirmedAt+' '+reference
    ].join('\n')+'\n[/TP-AUTH-LINK]';
  }

  async function buildAnnualConfirmationComment(certificate,row,profile,record,account,at,checkedDay = at.slice(0,10)) {
    const verified = validateAnnualAuthorizationRecord({GetHealthProfessionalResult:record},
      {...profile,authorizationId:record.AuthorizationID},checkedDay);
    if (verified.identity === 'conflict' || !annualAuthorizationNameComplete(record.FirstName+' '+record.LastName) ||
      profile.professionCodes.length !== 1 || !annualAuthorizationText(account) || !/^[1-9]\d*$/.test(certificate.courseId)) throw new Error('TP_ANNUAL_IDENTITY');
    const {base} = splitAnnualConfirmation(certificate.comment);
    const link = {workerId:row.id,workerNumber:row.number,courseId:certificate.courseId,profileName:profile.name,
      authorizationId:record.AuthorizationID,registerName:record.FirstName+' '+record.LastName,professionCode:record.ProfessionCode,
      confirmedAt:at,confirmedBy:account,contextHash:await annualConfirmationHash(base)};
    const footer = splitAuthorizationCheckedNote(certificate.comment).footer;
    // A fresh unknown status cannot replace the old footer. Never attach that
    // historical approval to a newly selected identity, even for legacy notes without an ID.
    if (verified.status === 'unknown' && footer) throw new Error('TP_ANNUAL_PRIOR_CHECK');
    const comment = await readableAnnualConfirmation(base,link) + footer;
    if (comment.length > 10000 || (await readAnnualConfirmation(comment,row,profile,certificate.courseId,at.slice(0,10))).status !== 'valid') throw new Error('TP_ANNUAL_NOTE');
    return comment;
  }

  function parseAnnualConfirmationCandidates(payload,profile,today) {
    if (!annualAuthorizationObject(payload) || Object.keys(payload).length !== 1 ||
      !Array.isArray(payload.GetHealthProfessionalsResult) || payload.GetHealthProfessionalsResult.length > 30) throw annualAuthorizationError();
    const records = payload.GetHealthProfessionalsResult.map(record => annualAuthorizationRecord(record,today));
    if (new Set(records.map(record => record.AuthorizationID)).size !== records.length) throw annualAuthorizationError();
    return records.filter(record => record.BirthDate === profile.birthDate && profile.professionCodes.length === 1 &&
      record.ProfessionCode === profile.professionCodes[0] && annualAuthorizationNameComplete(record.FirstName+' '+record.LastName));
  }

  async function fillEmptyAnnualCertificate(snapshot,row,profile,certificate,candidate,get,check,onWrite,inspect) {
    if (!certificate.courseId || typeof certificate.comment !== 'string' || certificate.comment.trim() || !check()) throw new Error('TP_ANNUAL_CHANGED');
    const freshProfile = readAnnualProfileHTML(await get('profile',row.id),row,snapshot.listValue,snapshot.account);
    if (JSON.stringify(profile) !== JSON.stringify(freshProfile)) throw new Error('TP_ANNUAL_CHANGED');
    const verified = validateAnnualAuthorizationRecord(await get('register',candidate.AuthorizationID),
      {...freshProfile,authorizationId:candidate.AuthorizationID},formatIsoDate());
    if (verified.identity !== 'exact' || verified.record.FirstName !== candidate.FirstName ||
      verified.record.LastName !== candidate.LastName) throw new Error('TP_ANNUAL_CHANGED');
    const inspection = inspect ? await inspect(verified) : null;
    await get.enterCommit();
    const finalProfile = readAnnualProfileHTML(await get('profile',row.id),row,snapshot.listValue,snapshot.account);
    if (JSON.stringify(profile) !== JSON.stringify(finalProfile)) throw new Error('TP_ANNUAL_CHANGED');
    const fresh = parseAnnualCertificateHTML(await get('certificate',row.id),row.id,true);
    if (fresh.courseId !== certificate.courseId || fresh.comment !== certificate.comment || fresh.comment.trim()) throw new Error('TP_ANNUAL_CHANGED');
    const record = verified.record, at = new Date().toISOString();
    const lines = ['Navn: '+record.FirstName+' '+record.LastName,
      'Faggruppe: '+(record.ProfessionCode==='5152'?'Social- og sundhedsassistent':'Sygeplejerske'),
      'Autorisations-ID: '+record.AuthorizationID];
    if (record.AuthorizationDate) lines.push('Autorisationsdato: '+formatAuthorizationDate(record.AuthorizationDate));
    lines.push('Registeropslag: '+at,'Indsat automatisk efter entydigt match på navn, fødselsdato og faggruppe.');
    let comment = fresh.comment + (fresh.comment ? '\n' : '') + lines.join('\n');
    if (inspection) comment = await buildAuthorizationCheckedComment({...fresh,comment},row,profile,
      {state:verified.status,identity:verified.identity,authorizationId:record.AuthorizationID,...inspection},snapshot.account,at);
    if (!check()) throw new Error('TP_ANNUAL_SCOPE');
    if (comment.length > 10000) throw new Error('TP_ANNUAL_NOTE');
    get.beforeWrite?.();
    // A started write may commit even if its acknowledgement or the following read is lost.
    onWrite('started');
    try {
      try { await get('save-certificate',{workerId:row.id,courseId:fresh.courseId,comment}); }
      catch (_) { if (!check()) throw new Error('TP_ANNUAL_SAVE_UNKNOWN'); }
      const readback = parseAnnualCertificateHTML(await get('certificate',row.id),row.id,true);
      if (readback.courseId !== fresh.courseId || readback.comment !== comment || !check()) throw new Error('TP_ANNUAL_SAVE_UNKNOWN');
    } catch (_) { onWrite('unknown'); throw new Error('TP_ANNUAL_SAVE_UNKNOWN'); }
    onWrite('verified');
    verified.certificate = {...fresh,comment};
    verified.inspection = inspection;
    verified.checkNoteSaved = !!splitAuthorizationCheckedNote(comment).footer;
    return verified;
  }

  async function prepareAnnualConfirmation(snapshot,row,previous,get,check) {
    if (!['manual-id','manual-identity'].includes(previous.state) || !check()) throw new Error('TP_ANNUAL_SCOPE');
    const profile = readAnnualProfileHTML(await get('profile',row.id),row,snapshot.listValue,snapshot.account);
    if (profile.professionCodes.length !== 1) throw new Error('TP_ANNUAL_IDENTITY');
    const certificate = parseAnnualCertificateHTML(await get('certificate',row.id),row.id,true);
    if (!certificate.courseId) throw new Error('TP_ANNUAL_NOTE');
    if (typeof previous.certificateHash !== 'string' || previous.certificateHash !== await annualConfirmationHash(certificate.comment)) throw new Error('TP_ANNUAL_CHANGED');
    splitAnnualConfirmation(certificate.comment);
    let candidates;
    if (previous.state === 'manual-identity' && annualAuthorizationId(previous.authorizationId)) {
      const verified = validateAnnualAuthorizationRecord(await get('register',previous.authorizationId),
        {...profile,authorizationId:previous.authorizationId},formatIsoDate());
      if (verified.identity === 'conflict') throw new Error('TP_ANNUAL_IDENTITY');
      candidates = [verified.record];
    } else candidates = parseAnnualConfirmationCandidates(await get('candidates',{
      birthDate:profile.birthDate,professionCode:profile.professionCodes[0]}),profile,formatIsoDate());
    if (!check()) throw new Error('TP_ANNUAL_SCOPE');
    const preparedAt = Date.now();
    let consumed = false;
    return {profile,candidates,async save(id,mode) {
      if (consumed || !check() || Date.now()-preparedAt > 600000) throw new Error('TP_ANNUAL_SCOPE');
      // A second click must begin a new review, including after an uncertain write.
      consumed = true;
      const candidate = candidates.find(record => record.AuthorizationID === id);
      if (!candidate) throw new Error('TP_ANNUAL_IDENTITY');
      const freshProfile = readAnnualProfileHTML(await get('profile',row.id),row,snapshot.listValue,snapshot.account);
      if (JSON.stringify(profile) !== JSON.stringify(freshProfile)) throw new Error('TP_ANNUAL_CHANGED');
      const payload = await get('register',id);
      // Reuse the same civil day for the displayed status and the prior-note guard.
      // The UTC timestamp written into the link can still be on yesterday's date.
      const checkedDay = formatIsoDate();
      const verified = validateAnnualAuthorizationRecord(payload,{...freshProfile,authorizationId:id},checkedDay);
      if (verified.identity === 'conflict' || verified.record.FirstName !== candidate.FirstName ||
        verified.record.LastName !== candidate.LastName) throw new Error('TP_ANNUAL_CHANGED');
      const record = verified.record;
      const result = {state:verified.status,identity:'manual-confirmed',authorizationId:id,
        registerName:record.FirstName+' '+record.LastName,authorizationDate:record.AuthorizationDate,
        supervision:mode.supervision ? 'unknown' : 'excluded',items:[],checkedAt:Date.now()};
      // Supervision uncertainty never turns an identity confirmation into a clean result.
      if (mode.supervision) {
        try {
          const guid = parseAnnualRegisterSearch(await get('search',id),record);
          if (guid) { const extra = parseAnnualSupervisionHTML(await get('detail',guid),guid,record); result.supervision=extra.status; result.items=extra.items; }
        } catch (_) { if (!check()) throw new Error('TP_ANNUAL_SCOPE'); }
      }
      const finalProfile = readAnnualProfileHTML(await get('profile',row.id),row,snapshot.listValue,snapshot.account);
      if (JSON.stringify(freshProfile) !== JSON.stringify(finalProfile)) throw new Error('TP_ANNUAL_CHANGED');
      const fresh = parseAnnualCertificateHTML(await get('certificate',row.id),row.id,true);
      if (fresh.courseId !== certificate.courseId || fresh.comment !== certificate.comment) throw new Error('TP_ANNUAL_CHANGED');
      const at = new Date().toISOString();
      if (formatIsoDate() !== checkedDay) throw new Error('TP_ANNUAL_CHANGED');
      const linked = await buildAnnualConfirmationComment(fresh,row,freshProfile,record,snapshot.account,at,checkedDay);
      const comment = await buildAuthorizationCheckedComment({...fresh,comment:linked},row,freshProfile,result,snapshot.account,at);
      if (!check()) throw new Error('TP_ANNUAL_SCOPE');
      get.beforeWrite?.();
      try {
        await get('save-certificate',{workerId:row.id,courseId:fresh.courseId,comment});
      } catch (_) {
        // The server may have committed despite a lost response. Read once; never resend.
        if (!check()) throw new Error('TP_ANNUAL_SAVE_UNKNOWN');
      }
      let readback;
      try { readback = parseAnnualCertificateHTML(await get('certificate',row.id),row.id,true); }
      catch (_) { throw new Error('TP_ANNUAL_SAVE_UNKNOWN'); }
      if (readback.courseId !== fresh.courseId || readback.comment !== comment || !check()) throw new Error('TP_ANNUAL_SAVE_UNKNOWN');
      result.confirmedAt=at;
      return result;
    }};
  }

  function authorizationNoteTime(at) {
    if (typeof at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(at) ||
      !Number.isFinite(Date.parse(at)) || new Date(at).toISOString() !== at) throw new Error('TP_ANNUAL_NOTE');
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Copenhagen',
      year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at)).map(p=>[p.type,p.value]));
    return parts.day+'.'+parts.month+'.'+parts.year+' kl. '+parts.hour+'.'+parts.minute;
  }

  function splitAuthorizationCheckedNote(comment) {
    if (typeof comment !== 'string' || comment.length > 10000) throw new Error('TP_ANNUAL_NOTE');
    const marker = '\n\nAutorisationskontrol (Temponizer):\n';
    if (!comment.includes('Autorisationskontrol (Temponizer)')) return {base:comment,footer:''};
    const index = comment.indexOf(marker), footer = comment.slice(index);
    if (index < 0 || comment.indexOf(marker,index+1) !== -1 ||
      !/^\n\nAutorisationskontrol \(Temponizer\):\nResultat: (Gyldig|Midlertidig|Ikke gyldig)\nOffentligt tilsyn og begrænsninger: (Ikke kontrolleret|Ingen bemærkninger i det offentlige register|Oplysninger fundet - kræver gennemgang(?: \(ufuldstændig kontrol\))?|Kunne ikke bekræftes)\nAutorisation senest kontrolleret \d{2}\.\d{2}\.\d{4} kl\. \d{2}\.\d{2} af [^\r\n]+$/.test(footer)) throw new Error('TP_ANNUAL_NOTE');
    return {base:comment.slice(0,index),footer};
  }

  async function buildAuthorizationCheckedComment(certificate,row,profile,result,account,at) {
    if (!['valid','temporary','invalid'].includes(result.state) ||
      !['exact','attest-match','saved-confirmation','manual-confirmed'].includes(result.identity)) return certificate.comment;
    if (!annualAuthorizationId(result.authorizationId) || !annualAuthorizationText(account)) throw new Error('TP_ANNUAL_NOTE');
    let {base} = splitAuthorizationCheckedNote(certificate.comment);
    const saved = await readAnnualConfirmation(certificate.comment,row,profile,certificate.courseId,at.slice(0,10));
    if (saved.status === 'invalid') throw new Error('TP_ANNUAL_NOTE');
    if (saved.status === 'valid') {
      if (saved.link.authorizationId !== result.authorizationId) throw new Error('TP_ANNUAL_CHANGED');
      base = await readableAnnualConfirmation(splitAnnualConfirmation(certificate.comment).base,saved.link);
    } else {
      const ids = parseAnnualAuthorizationIds(base);
      if (['invalid','multiple'].includes(ids.status) || (ids.status === 'unique' && ids.ids[0] !== result.authorizationId)) throw new Error('TP_ANNUAL_CHANGED');
      if (ids.status === 'missing') base += (base ? '\n' : '')+'Autorisationsnummer: '+result.authorizationId+'\n';
    }
    const supervision = result.supervision === 'unknown' && result.items?.length
      ? 'Oplysninger fundet - kræver gennemgang (ufuldstændig kontrol)'
      : {excluded:'Ikke kontrolleret','none-published':'Ingen bemærkninger i det offentlige register',
      published:'Oplysninger fundet - kræver gennemgang',unknown:'Kunne ikke bekræftes'}[result.supervision];
    if (!supervision) throw new Error('TP_ANNUAL_NOTE');
    const comment = base+'\n\nAutorisationskontrol (Temponizer):\nResultat: '+
      {valid:'Gyldig',temporary:'Midlertidig',invalid:'Ikke gyldig'}[result.state]+
      '\nOffentligt tilsyn og begrænsninger: '+supervision+
      '\nAutorisation senest kontrolleret '+authorizationNoteTime(at)+' af '+account;
    if (comment.length > 10000) throw new Error('TP_ANNUAL_NOTE');
    return comment;
  }

  async function saveAuthorizationCheckedNote(snapshot,row,profile,certificate,result,get,check,onWrite = () => {}) {
    const comment = await buildAuthorizationCheckedComment(certificate,row,profile,result,snapshot.account,new Date().toISOString());
    if (comment === certificate.comment) return false;
    await get.enterCommit();
    const freshProfile = readAnnualProfileHTML(await get('profile',row.id),row,snapshot.listValue,snapshot.account,snapshot.single === true);
    if (JSON.stringify(profile) !== JSON.stringify(freshProfile)) throw new Error('TP_ANNUAL_CHANGED');
    const fresh = parseAnnualCertificateHTML(await get('certificate',row.id),row.id,true);
    if (fresh.courseId !== certificate.courseId || fresh.comment !== certificate.comment || !fresh.courseId) throw new Error('TP_ANNUAL_CHANGED');
    if (!check()) throw new Error('TP_ANNUAL_SCOPE');
    get.beforeWrite?.();
    onWrite('started');
    try {
      try { await get('save-certificate',{workerId:row.id,courseId:fresh.courseId,comment}); }
      catch (_) { if (!check()) throw new Error('TP_ANNUAL_SAVE_UNKNOWN'); }
      const readback = parseAnnualCertificateHTML(await get('certificate',row.id),row.id,true);
      if (readback.courseId !== fresh.courseId || readback.comment !== comment || !check()) throw new Error('TP_ANNUAL_SAVE_UNKNOWN');
    } catch (_) { onWrite('unknown'); throw new Error('TP_ANNUAL_SAVE_UNKNOWN'); }
    onWrite('verified');
    return comment;
  }

  let disposeAuthorizationNoteContext = null;
  function createSingleAuthorizationNoteContext(originalProfile) {
    disposeAuthorizationNoteContext?.();
    const current = () => {
      const url = new URL(location.href);
      return {id:url.searchParams.get('page') === 'showvikaroplysninger' ? url.searchParams.get('vikar_id') : '',
        number:document.getElementById('vikar_nr')?.value,account:annualAccountIdentity(document),
        listValue:document.getElementById('misc_text_typer-22')?.value,profile:readAuthorizationProfile()};
    };
    try {
      const initial = current(), fingerprint = JSON.stringify(initial), controller = new AbortController();
      if (!/^[1-9]\d{0,8}$/.test(initial.id) || !initial.number || !initial.account || typeof initial.listValue !== 'string' ||
        JSON.stringify(initial.profile) !== JSON.stringify(originalProfile)) return null;
      let closed = false, pending = false;
      const check = () => {
        try { if (!closed && !controller.signal.aborted && JSON.stringify(current()) === fingerprint) return true; } catch (_) {}
        controller.abort(); return false;
      };
      const changed = event => {
        if (event.target?.matches?.('#navn,#cpr_nr,#vikar_nr,#misc_text_typer-22,[id^="kursusrow_"] textarea')) controller.abort();
        check();
      };
      const abort = () => controller.abort();
      const timer = setTimeout(() => dispose(),600000), pulse = setInterval(check,1000);
      document.addEventListener('input',changed,true); document.addEventListener('change',changed,true);
      window.addEventListener('pagehide',abort,{once:true});
      const dispose = () => {
        closed=true; controller.abort(); clearTimeout(timer); clearInterval(pulse);
        document.removeEventListener('input',changed,true); document.removeEventListener('change',changed,true);
        window.removeEventListener('pagehide',abort);
        if (disposeAuthorizationNoteContext === dispose) disposeAuthorizationNoteContext=null;
      };
      disposeAuthorizationNoteContext=dispose;
      dispose.pendingWrite=()=>pending;
      return {initial,check,controller,dispose,writeState:state=>{pending=state==='started';}};
    } catch (_) { return null; }
  }

  async function persistSingleAuthorizationNote(record,context,confirmed = false,onVerified = () => {}) {
    if (!context || !navigator.locks?.request || !annualTransportSupported()) throw new Error('TP_ANNUAL_SCOPE');
    const {initial,check,controller} = context;
    if (!check()) throw new Error('TP_ANNUAL_SCOPE');
    return navigator.locks.request('tpAnnualAuthorizationV1',{ifAvailable:true},async lock => {
      if (!lock) throw new Error('TP_ANNUAL_BUSY');
      if (!check()) throw new Error('TP_ANNUAL_SCOPE');
      const snapshot={account:initial.account,listValue:initial.listValue,single:true};
      const row={id:initial.id,number:initial.number,name:initial.profile.name,professionCodes:[initial.profile.professionCode]};
      const request=createAnnualAuthorizationRequests(check);
      const get=(kind,key)=>request(kind,key,controller.signal);
      get.enterCommit=async()=>{ if (!check()) throw new Error('TP_ANNUAL_SCOPE'); };
      const profile=readAnnualProfileHTML(await get('profile',row.id),row,snapshot.listValue,snapshot.account,true);
      if (profile.birthDate !== initial.profile.birthDate) throw new Error('TP_ANNUAL_CHANGED');
      const certificate=parseAnnualCertificateHTML(await get('certificate',row.id),row.id,true);
      // The note format intentionally keeps only the last check. Never treat a
      // skipped supervision lookup as clearing a prior finding. Do not retain it.
      context.priorSupervisionFinding = splitAuthorizationCheckedNote(certificate.comment).footer
        .includes('Offentligt tilsyn og begrænsninger: Oplysninger fundet - kræver gennemgang');
      // A visible native editor may otherwise autosave an old copy over the new note.
      const editorSnapshot = () => {
        const editors=document.querySelectorAll('#kursusrow_'+certificate.courseId+' textarea');
        if (editors.length > 1) throw new Error('TP_ANNUAL_CHANGED');
        if (!editors.length) return null;
        const local=parseAnnualCertificateHTML(document.body.outerHTML,row.id,true);
        if (local.courseId !== certificate.courseId) throw new Error('TP_ANNUAL_CHANGED');
        return editors[0];
      };
      get.beforeWrite=()=>{
        request.checkWrite();
        const editor=editorSnapshot();
        if (editor && editor.value !== certificate.comment) throw new Error('TP_ANNUAL_CHANGED');
      };
      get.beforeWrite();
      const payload=await get('register',record.AuthorizationID);
      const verified=validateAnnualAuthorizationRecord(payload,
        {...profile,authorizationId:record.AuthorizationID},formatIsoDate());
      if (verified.identity === 'conflict' || verified.record.FirstName !== record.FirstName || verified.record.LastName !== record.LastName) throw new Error('TP_ANNUAL_CHANGED');
      if (verified.identity !== 'exact' && !confirmed) throw new Error('TP_ANNUAL_IDENTITY');
      onVerified({...payload.GetHealthProfessionalResult,...verified.record},verified.status);
      const saved=await saveAuthorizationCheckedNote(snapshot,row,profile,certificate,
        {state:verified.status,identity:verified.identity === 'exact' ? 'exact' : 'manual-confirmed',
          authorizationId:record.AuthorizationID,supervision:'excluded'},get,check,context.writeState);
      if (saved) {
        try {
          const editor=editorSnapshot();
          if (editor) {
            if (![certificate.comment,saved].includes(editor.value)) throw new Error('TP_ANNUAL_CHANGED');
            // Re-read the current editor: native tab rendering may have replaced it.
            editor.value=saved;
          }
        } catch (_) { throw new Error('TP_ANNUAL_SAVE_UNKNOWN'); }
      }
      return saved;
    });
  }

  async function recordSingleAuthorizationCheck(button,record,context,confirmed = false) {
    const popup=document.getElementById('tpAuthorizationLookupPopup');
    if (!popup || popup.hidden) { context?.dispose(); return; }
    const profile=context?.initial.profile;
    // A search result is only a candidate, even after a manual choice.
    showAuthorizationLookupPopup(button,{state:'loading',title:'Kontrollerer autorisation',profile});
    let verified=false;
    const status=document.createElement('p');status.setAttribute('role','status');
    status.style.cssText='margin:0;padding:8px 12px;font-size:12px;line-height:1.4';
    status.textContent='Kontrollerer person og gyldighed i registeret…';
    popup.querySelector('[data-check-note]')?.remove();status.dataset.checkNote='';
    popup.insertBefore(status,popup.querySelector('footer'));
    try {
      const saved=await persistSingleAuthorizationNote(record,context,confirmed,(fresh,state)=>{
        // Register validity remains visible even if the subsequent save is uncertain.
        if (context.check() && popup.isConnected && !popup.hidden) {
          verified=true;
          showAuthorizationRecord(button,fresh,profile,state);
          status.textContent='Gemmer kontrolnotat i Autorisationsbevis…';
          popup.insertBefore(status,popup.querySelector('footer'));
        }
      });
      status.textContent=saved?'Seneste kontrol gemt i Autorisationsbevis.':'Kontrolnotat ikke opdateret.';
      status.textContent += ' Tilsyn er ikke kontrolleret ved dette enkeltopslag.';
      if (context?.priorSupervisionFinding) status.textContent += ' Et tidligere tilsynsfund kræver stadig gennemgang.';
      status.dataset.outcome=context?.priorSupervisionFinding?'warning':saved?'saved':'unchanged';
    } catch (error) {
      if (!verified && status.isConnected && !popup.hidden) {
        showAuthorizationLookupPopup(button,{state:'warning',title:'Gyldighed kunne ikke bekræftes',profile});
        popup.insertBefore(status,popup.querySelector('footer'));
      }
      status.dataset.outcome='warning';
      status.textContent=error.message==='TP_ANNUAL_SAVE_UNKNOWN'?'Gemning uafklaret. Kontrollér Autorisationsbevis før et nyt forsøg.':
        error.message==='TP_ANNUAL_BUSY'?'Kontrolnotat ikke gemt: en anden kontrol er i gang.':'Kontrolnotat ikke gemt. Kontrollér Autorisationsbevis og profiloplysninger.';
    } finally {context?.dispose();positionAuthorizationLookupPopup(button,popup);}
  }
  function showAnnualConfirmation(host,snapshot,row,previous,mode,request,scopeCheck,onResult,onDismiss,execute) {
    const panel = document.createElement('section'); panel.id='tpAnnualMatch'; panel.setAttribute('aria-label','Manuelt personmatch');
    panel.innerHTML='<h3 tabindex="-1">Gennemgå match</h3><p class="tpMatchPerson"></p><p class="tpMatchStatus" role="status"></p><div class="tpMatchCandidates"></div><p class="tpMatchWarning">Personkobling, ikke godkendelse af autorisation. Eksisterende attesttekst bevares. Undgå samtidig redigering af denne attest.</p><button type="button" class="tpMatchSave" disabled>Bekræft og gem på vikaren</button> <button type="button" class="tpMatchCancel">Annuller</button>';
    host.appendChild(panel);
    const status=panel.querySelector('.tpMatchStatus'),choices=panel.querySelector('.tpMatchCandidates'),save=panel.querySelector('.tpMatchSave');
    panel.querySelector('.tpMatchPerson').textContent=row.name;
    let closed=false,session=null,selected='',pending=false,controller=null,operationSignal=null,writeStarted=false,writeSettled=false,uncertain=false;
    const check=()=>!closed && !controller?.signal.aborted && !operationSignal?.aborted && scopeCheck();
    const executeOperation=execute || ((action,signal)=>navigator.locks.request('tpAnnualAuthorizationV1',{ifAvailable:true},lock=>{
      if(!lock)throw new Error('TP_ANNUAL_BUSY');return action(signal);
    }));
    const markUncertain=()=>{if(writeStarted&&!writeSettled&&!uncertain){uncertain=true;onResult({...previous,state:'manual-save-unknown',identity:'unconfirmed'});}};
    const dispose=()=>{markUncertain();closed=true;controller?.abort();session=null;selected='';panel.replaceChildren();panel.remove();};
    dispose.pendingWrite=()=>writeStarted&&!writeSettled;
    const dismiss=()=>{dispose();onDismiss();};
    panel.querySelector('.tpMatchCancel').addEventListener('click',dismiss);
    panel.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dismiss();}});
    async function operation(action) {
      if(pending || closed)return;
      pending=true;save.disabled=true;controller=new AbortController();operationSignal=controller.signal;
      status.textContent='Afventer sikkert kontrolpunkt…';
      for(const input of choices.querySelectorAll('input'))input.disabled=true;
      const timer=setTimeout(()=>controller.abort(),120000);
      try {
        await executeOperation(async signal=>{
          operationSignal=signal;
          if(!check())throw new Error('TP_ANNUAL_SCOPE');
          const get=(kind,key)=>{
            if(kind==='save-certificate'){request.checkWrite?.();writeStarted=true;}
            return request(kind,key,operationSignal);
          };
          get.beforeWrite=()=>request.checkWrite?.();
          await action(get);
        },controller.signal);
      } catch(error) {
        markUncertain();
        if(!closed){
          session=null;choices.replaceChildren();selected='';
          const messages={TP_ANNUAL_BUSY:'En anden fane arbejder med autorisationskontrol.',TP_ANNUAL_CHANGED:'Profilen, attesten eller registerpersonen er ændret. Start årskontrollen igen; intet er gemt herfra.',TP_ANNUAL_NOTE:'Attestkommentaren kræver kontrol på profilen før gemning.',TP_ANNUAL_SAVE_UNKNOWN:'Gemningen kunne ikke bekræftes. Kontrollér attesten på profilen og start kontrollen igen.'};
          messages.TP_ANNUAL_PRIOR_CHECK='Gyldigheden er uafklaret. Personkoblingen er ikke gemt. Gennemgå det tidligere kontrolnotat i Autorisationsbevis.';
          status.textContent=messages[error.message] || 'Kontrollen kunne ikke afsluttes. Kontrollér attesten på profilen, og åbn match igen.';
        }
      } finally {clearTimeout(timer);pending=false;if(!closed){save.disabled=!session || !selected;for(const input of choices.querySelectorAll('input'))input.disabled=false;}}
    }
    save.addEventListener('click',()=>operation(async()=>{
      if(!session || !selected)return;
      status.textContent='Genkontrollerer og gemmer personkobling…';
      const result=await session.save(selected,mode);
      if(!check())throw new Error('TP_ANNUAL_SAVE_UNKNOWN');
      writeSettled=true;onResult(result);dispose();onDismiss();
    }));
    panel.querySelector('h3').focus();
    void operation(async get=>{
      status.textContent='Henter friske registeroplysninger…';
      session=await prepareAnnualConfirmation(snapshot,row,previous,get,check);
      if(!check())throw new Error('TP_ANNUAL_SCOPE');
      status.textContent=session.candidates.length ? 'Fødselsdato og faggruppe stemmer. Personens identitet skal bekræftes manuelt.' : 'Ingen kandidater fundet med samme fødselsdato og faggruppe.';
      for(const record of session.candidates){
        const label=document.createElement('label'),radio=document.createElement('input'),text=document.createElement('span'),link=document.createElement('a');
        radio.type='radio';radio.name='tpAnnualPerson';radio.value=record.AuthorizationID;
        text.textContent=record.FirstName+' '+record.LastName+' · '+record.BirthDate+' · '+(record.ProfessionCode==='5152'?'SSA':'SPL')+' · '+record.AuthorizationID;
        radio.addEventListener('change',()=>{selected=radio.value;save.disabled=pending;});
        link.textContent='Åbn register ↗';link.href=buildAuthorizationRegisterURL(record);link.target='_blank';link.rel='noopener noreferrer';
        label.append(radio,text);choices.append(label,link);
      }
    });
    return dispose;
  }

  function createAnnualAuthorizationRun(snapshot, options, dependencies) {
    if (!Array.isArray(snapshot?.rows) || snapshot.rows.length > 300 || !snapshot.rows.length) {
      throw new Error('TP_ANNUAL_SCOPE');
    }
    const rows = snapshot.rows.filter(row => row.active && row.professionCodes?.length)
      .map(row => ({...row, professionCodes:[...row.professionCodes]}));
    const mode = Object.freeze({supervision:options.supervision === true});
    const controller = new AbortController();
    let wake = null, started = false, deadline, reviewJob = null, activeReview = null;
    const run = {
      state:'ready', rows, results:[], excluded:snapshot.rows.length - rows.length,
      current:0, mode, signal:controller.signal, reviewing:false,
      review(action,signal) {
        if (!['running','paused'].includes(run.state) || controller.signal.aborted || signal?.aborted || typeof action !== 'function') return Promise.reject(new Error('TP_ANNUAL_SCOPE'));
        if (reviewJob || activeReview) return Promise.reject(new Error('TP_ANNUAL_BUSY'));
        return new Promise((resolve,reject) => {
          const linked = new AbortController();
          const job = {action,resolve,reject,signal:linked.signal,cleanup:() => {
            controller.signal.removeEventListener('abort',abort); signal?.removeEventListener('abort',abort);
          }};
          const abort = () => {
            linked.abort();
            if (reviewJob === job) { reviewJob=null;job.cleanup();reject(new Error('TP_ANNUAL_STOP')); }
          };
          reviewJob=job;
          controller.signal.addEventListener('abort',abort,{once:true}); signal?.addEventListener('abort',abort,{once:true});
          wake?.(); wake=null;
        });
      },
      pause() { if (run.state === 'running') { run.state = 'paused'; notify(); } },
      resume() { if (run.state === 'paused') { run.state = 'running'; wake?.(); wake = null; notify(); } },
      stop(reason = 'manual') {
        if (['complete','busy','failed','stopped','invalidated'].includes(run.state)) return;
        run.stopReason = reason;
        run.state = 'stopped'; controller.abort(); wake?.(); wake = null; notify();
      },
      invalidate(reason = 'scope') {
        run.stopReason = reason;
        run.state = 'invalidated'; controller.abort(); wake?.(); wake = null;
        run.results.length = 0; run.rows.length = 0; notify();
      },
      dispose() { run.stop(); run.results.length = 0; run.rows.length = 0; },
      async start() {
        if (started) return;
        started = true;
        deadline = setTimeout(() => run.stop('deadline'), 60 * 60 * 1000);
        try {
          await dependencies.lock(async acquired => {
            if (controller.signal.aborted) return;
            if (!acquired) { run.state = 'busy'; notify(); return; }
            run.state = 'running'; notify();
            for (const row of rows) {
              await checkpoint();
              const result = await dependencies.process(row, mode, controller.signal, checkpoint);
              if (result.state === 'manual-save-unknown') {
                if (controller.signal.aborted) return;
                if (!dependencies.check()) { if (run.state !== 'invalidated') run.invalidate(); return; }
              } else await checkpoint();
              run.results.push({row, ...result});
              run.current += 1; notify();
              if (result.state === 'manual-save-unknown') { run.stop('save'); return; }
            }
            await checkpoint(true);
          });
        } catch (error) {
          if (!controller.signal.aborted) {
            if (!dependencies.check()) {
              if (run.state !== 'invalidated') run.invalidate();
            } else if (error?.code === 'ANNUAL_PROFILE_SOURCE_INVALID') run.invalidate('profile');
            else {
              // Never copy an error message, URL or profile field to the status.
              const causes = new Map([
                ['TP_ANNUAL_NETWORK','network'], ['TP_ANNUAL_TIMEOUT','timeout'],
                ['TP_ANNUAL_LIMIT','limit'], ['TP_ANNUAL_PRESSURE','pressure'],
                ['TP_ANNUAL_HTTP','server'], ['TP_ANNUAL_SAVE_UNKNOWN','save'],
                ['TP_ANNUAL_CHANGED','changed'], ['TP_ANNUAL_SCOPE','scope']
              ]);
              run.stopReason = causes.get(error?.message) || (error?.name === 'TypeError' ? 'network' : 'source');
              run.state = 'failed'; controller.abort(); notify();
            }
          }
        } finally { clearTimeout(deadline); }
      }
    };
    async function performReview() {
      const job = reviewJob; reviewJob=null; activeReview=job; run.reviewing=true;
      try {
        notify();
        const result = await job.action(job.signal);
        if (job.signal.aborted) throw new Error('TP_ANNUAL_STOP');
        if (!dependencies.check()) { if (run.state !== 'invalidated') run.invalidate(); throw new Error('TP_ANNUAL_SCOPE'); }
        job.resolve(result);
      } catch (error) { job.reject(error); }
      finally { job.cleanup();activeReview=null;run.reviewing=false;notify(); }
    }
    async function checkpoint(complete = false) {
      for (;;) {
        if (controller.signal.aborted) throw new Error('TP_ANNUAL_STOP');
        if (!dependencies.check()) { if (run.state !== 'invalidated') run.invalidate(); throw new Error('TP_ANNUAL_SCOPE'); }
        // No second lock or parallel transport: the batch lends its held lock here.
        if (reviewJob) { await performReview(); continue; }
        if (run.state !== 'paused') {
          // Close admission in this turn, before awaiting the completed checkpoint.
          if (complete) { run.state = 'complete'; notify(); }
          return;
        }
        await new Promise(resolve => { wake = resolve; });
      }
    }
    function notify() { dependencies.changed?.(run); }
    return run;
  }

  function createAnnualAuthorizationRequests(check, onHalt = () => {}) {
    let publicCalls = 0, nativeCalls = 0, lastPublicAt = -Infinity, intervalMs = 1000, cooldownUntil = 0, halted = false;
    const halt = () => { if (!halted) { halted = true; onHalt(); } return new Error('TP_ANNUAL_PRESSURE'); };
    const request = async function request(kind,key,signal,checkpoint = async () => {}) {
      if (halted) throw halt();
      await checkpoint();
      if (halted) throw halt();
      if (signal.aborted || !check()) throw new Error('TP_ANNUAL_SCOPE');
      const publicRead = ['register','search','detail','candidates'].includes(kind);
      if (!publicRead) {
        // Never send a write if the same serial run cannot afford its readback.
        if (kind === 'save-certificate' && nativeCalls + 2 > 2700) throw new Error('TP_ANNUAL_LIMIT');
        if (++nativeCalls > 2700) throw new Error('TP_ANNUAL_LIMIT');
      }
      let result;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (publicRead) {
          for (;;) {
            await checkpoint();
            if (halted) throw halt();
            if (signal.aborted || !check()) throw new Error('TP_ANNUAL_SCOPE');
            // Manual review may have moved either shared deadline at the checkpoint.
            const now = performance.now();
            if (cooldownUntil - now > 30000) throw halt();
            const delay = Math.max(0, intervalMs - (now - lastPublicAt), cooldownUntil - now);
            if (!delay) break;
            await annualAuthorizationDelay(delay,signal);
          }
          if (++publicCalls > 1500) throw new Error('TP_ANNUAL_LIMIT');
        }
        try {
          // The public transport starts synchronously. Count from dispatch, after
          // request preparation but before waiting for a potentially slow reply.
          const pending = annualAuthorizationRequest(kind,key,signal);
          if (publicRead) lastPublicAt = performance.now();
          result = await pending;
          break;
        } catch (error) {
          if (!publicRead || error?.message !== 'TP_ANNUAL_HTTP' || ![429,503].includes(error.status) ||
            !Number.isSafeInteger(error.retryAfterMs) || error.retryAfterMs < 0) throw error;
          intervalMs = Math.min(8000, intervalMs * 2);
          cooldownUntil = Math.max(cooldownUntil, performance.now() + Math.max(5000, error.retryAfterMs));
          if (attempt === 1 || error.retryAfterMs > 30000) throw halt();
        }
      }
      await checkpoint();
      if (signal.aborted || !check()) throw new Error('TP_ANNUAL_SCOPE');
      return result;
    };
    request.checkWrite = () => {
      if (halted) throw halt();
      if (!check()) throw new Error('TP_ANNUAL_SCOPE');
      if (nativeCalls + 2 > 2700) throw new Error('TP_ANNUAL_LIMIT');
    };
    return request;
  }

  function createAnnualAuthorizationProcessor(snapshot, check, onWrite = () => {}, request = createAnnualAuthorizationRequests(check)) {
    const {listValue,account} = snapshot;
    return async (row,mode,signal,checkpoint = async () => {}) => {
      await checkpoint();
      if (signal.aborted || !check()) throw new Error('TP_ANNUAL_SCOPE');
      if (!annualAuthorizationNameComplete(row.name)) return {state:'manual-profile',supervision:'not-checked'};
      let committing = false;
      const trackWrite = state => { if (state !== 'started') committing = false; onWrite(state); };
      // Do not suspend a validated empty-field snapshot. Stop and scope checks still apply.
      const get = (kind,key) => request(kind,key,signal,committing ? undefined : checkpoint);
      get.enterCommit = async () => { await checkpoint(); committing = true; };
      get.beforeWrite = () => request.checkWrite?.();
      const inspect = async verified => {
        if (!mode.supervision) return {supervision:'excluded',items:[]};
        const guid = parseAnnualRegisterSearch(await get('search',verified.record.AuthorizationID),verified.record);
        if (!guid) return {supervision:'unknown',items:[]};
        const extra = parseAnnualSupervisionHTML(await get('detail',guid),guid,verified.record);
        return {supervision:extra.status,items:extra.items};
      };
      let profile;
      try {
        profile = readAnnualProfileHTML(await get('profile',row.id),row,listValue,account);
      } catch (error) {
        if (error.code === 'ANNUAL_PROFILE_IDENTITY_INCOMPLETE') return {state:'manual-profile',supervision:'not-checked'};
        throw error;
      }
      if (profile.professionCodes.length !== 1) return {state:'manual-profile',supervision:'not-checked'};
      const ids = parseAnnualCertificateHTML(await get('certificate',row.id),row.id,true);
      const certificateHash = await annualConfirmationHash(ids.comment);
      const saved = await readAnnualConfirmation(ids.comment,row,profile,ids.courseId,formatIsoDate());
      let verified, automaticallySaved = false;
      if (saved.status === 'absent' && ids.courseId && !ids.comment.trim()) {
        const candidates = parseAnnualConfirmationCandidates(await get('candidates',{
          birthDate:profile.birthDate,professionCode:profile.professionCodes[0]}),profile,formatIsoDate());
        const exact = candidates.filter(record => normalizeAuthorizationName(record.FirstName+' '+record.LastName) === normalizeAuthorizationName(profile.name));
        if (exact.length === 1) {
          try { verified = await fillEmptyAnnualCertificate(snapshot,row,profile,ids,exact[0],get,check,trackWrite,async value => {
            try { return await inspect(value); }
            catch (error) {
              if (error.message === 'TP_ANNUAL_PRESSURE' || signal.aborted || !check()) throw error;
              return {supervision:'unknown',items:[]};
            }
          }); automaticallySaved = true; }
          catch (error) { if (error.message === 'TP_ANNUAL_SAVE_UNKNOWN') return {state:'manual-save-unknown',supervision:'not-checked'}; throw error; }
        }
      }
      if (!verified) {
        if (saved.status === 'invalid' || (saved.status !== 'valid' && ids.status !== 'unique')) return {state:'manual-id',idStatus:ids.status,certificateHash,supervision:'not-checked'};
        const id = saved.status === 'valid' ? saved.link.authorizationId : ids.ids[0];
        verified = validateAnnualAuthorizationRecord(await get('register',id),{...profile,authorizationId:id},formatIsoDate());
      }
      if (verified.identity === 'conflict') return {state:'manual-conflict',identity:'conflict',supervision:'not-checked'};
      const record = verified.record;
      const id = record?.AuthorizationID;
      const result = {state:verified.status,identity:verified.identity,authorizationId:id,
        registerName:record ? record.FirstName + ' ' + record.LastName : '',
        authorizationDate:record?.AuthorizationDate || '',
        supervision:mode.supervision ? 'not-checked' : 'excluded',items:[],checkedAt:Date.now()};
      if (automaticallySaved) result.certificateSaved = 'automatic';
      if (saved.status === 'valid' && normalizeAuthorizationName(saved.link.registerName) === normalizeAuthorizationName(result.registerName)) {
        result.identity = 'saved-confirmation';
        result.confirmedAt = saved.link.confirmedAt;
      } else if (saved.status === 'absent' && ids.status === 'unique' && verified.identity === 'name-difference' &&
        annualAuthorizationStoredNameMatch(profile.name,result.registerName)) {
        result.identity = 'attest-match';
      } else if (verified.identity !== 'exact' || saved.status === 'valid') { result.state = 'manual-identity'; result.certificateHash=certificateHash; return result; }
      Object.assign(result,verified.inspection || await inspect(verified));
      try {
        result.checkNoteSaved = automaticallySaved ? verified.checkNoteSaved : !!(await saveAuthorizationCheckedNote(snapshot,row,profile,ids,result,get,check,state => {
          if (state !== 'started') committing = false;
          onWrite(state,'note');
        }));
      } catch (error) {
        if (error.message === 'TP_ANNUAL_SAVE_UNKNOWN') return {...result,state:'manual-save-unknown'};
        throw error;
      }
      return result;
    };
  }

  function annualAuthorizationDelay(ms,signal) {
    return new Promise((resolve,reject) => {
      if (signal.aborted) { reject(new Error('TP_ANNUAL_STOP')); return; }
      const abort = () => { clearTimeout(timer); reject(new Error('TP_ANNUAL_STOP')); };
      const timer = setTimeout(() => { signal.removeEventListener('abort',abort); resolve(); },ms);
      signal.addEventListener('abort',abort,{once:true});
    });
  }

  function annualSupervisionResultState(result) {
    return result.supervision === 'none-published' && result.items?.length > 0
      ? 'unknown' : result.supervision;
  }

  function summarizeAnnualAuthorization(current,total) {
    const results = current.results;
    const count = predicate => results.filter(predicate).length;
    const identityVerified = result => ['exact','attest-match','manual-confirmed','saved-confirmation'].includes(result.identity);
    const verified = result => identityVerified(result) && ['valid','temporary','invalid'].includes(result.state);
    return {processed:results.length,remaining:Math.max(0,total-results.length),
      valid:count(result => verified(result) && result.state === 'valid'),
      temporary:count(result => verified(result) && result.state === 'temporary'),
      invalid:count(result => verified(result) && result.state === 'invalid'),
      manual:count(result => !verified(result)),
      confirmed:count(result => result.identity === 'manual-confirmed'),
      automaticallySaved:count(result => result.certificateSaved === 'automatic'),
      findings:count(result => result.supervision === 'published' || result.items?.length > 0),
      noPublished:count(result => annualSupervisionResultState(result) === 'none-published'),
      extraUnknown:count(result => !['none-published','published','excluded'].includes(annualSupervisionResultState(result))),
      followup:count(result => !identityVerified(result) || result.state !== 'valid' ||
        (current.mode.supervision && result.supervision !== 'none-published') || result.items?.length > 0)};
  }

  function injectAnnualAuthorizationStyles() {
    if (document.getElementById('tpAnnualStyles')) return;
    const style = document.createElement('style'); style.id = 'tpAnnualStyles';
    style.textContent = `
      #tpAnnualButton{margin:6px 0;padding:6px 10px;background:#69ad2f;color:#fff;border:1px solid #559a25;border-radius:3px;cursor:pointer}
      #tpAnnualListOptions{display:flex;align-items:flex-start;gap:5px;font:12px/1.4 Arial,sans-serif;max-width:300px;margin:4px 0;white-space:normal}
      #tpAnnualListOptions input{flex:0 0 auto;margin:2px 0 0}
      #tpAnnualButton:disabled{opacity:.6;cursor:wait}
      #tpAnnualDialog{box-sizing:border-box;width:min(1200px,calc(100vw - 32px));max-height:calc(100vh - 32px);padding:0;border:1px solid #9ba2a7;border-radius:4px;color:#30363a;background:#fff;font:13px/1.4 Arial,sans-serif;letter-spacing:0}
      #tpAnnualDialog::backdrop{background:rgba(0,0,0,.35)}
      #tpAnnualDialog header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;background:#ededed;border-bottom:1px solid #b5b8bb}
      #tpAnnualDialog h2{font:600 16px/1.4 Arial,sans-serif;margin:0;overflow-wrap:anywhere}
      #tpAnnualDialog button{font:13px Arial,sans-serif;border:1px solid #aeb5ba;background:#f8f8f8;color:#30363a;border-radius:3px;min-height:32px;padding:6px 10px;cursor:pointer}
      #tpAnnualDialog button:disabled{opacity:.5;cursor:default}
      #tpAnnualDialog button:focus-visible,#tpAnnualDialog a:focus-visible{outline:2px solid #1673af;outline-offset:2px}
      #tpAnnualDialog .tpAnnualControls{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:12px 16px;border-bottom:1px solid #d4d7da}
      #tpAnnualDialog label{display:flex;gap:6px;align-items:center;flex:1 1 290px}
      #tpAnnualDialog input{margin:0;width:16px;height:16px;flex-shrink:0}
      #tpAnnualDialog .tpAnnualSummary{padding:10px 16px;margin:0}
      #tpAnnualDialog #tpAnnualReport{padding:12px 16px;border-top:1px solid #b5b8bb;background:#f5f7f5}
      #tpAnnualDialog #tpAnnualReport[hidden]{display:none}#tpAnnualDialog #tpAnnualReport p{margin:4px 0}
      #tpAnnualDialog .tpAnnualTable{max-height:55vh;overflow:auto;border-top:1px solid #d4d7da}
      #tpAnnualDialog table{border-collapse:collapse;width:100%;table-layout:fixed;font:12px/1.4 Arial,sans-serif}
      #tpAnnualDialog th,#tpAnnualDialog td{padding:8px 10px;border-bottom:1px solid #e0e3e5;text-align:left;vertical-align:top;overflow-wrap:anywhere}
      #tpAnnualDialog th{background:#eee;position:sticky;top:0;font-weight:600;z-index:1}
      #tpAnnualDialog th:first-child{width:23%}#tpAnnualDialog th:nth-child(2){width:25%}#tpAnnualDialog th:nth-child(3){width:34%}#tpAnnualDialog th:last-child{width:18%}
      #tpAnnualDialog a{color:#0073a6}#tpAnnualDialog small{display:block;color:#626a70;font-size:11px}
      #tpAnnualDialog .tpAnnualReview{color:#8c5500}#tpAnnualDialog .tpAnnualValid{color:#357429}
      #tpAnnualDialog footer{padding:10px 16px;color:#626a70;background:#f4f5f5;border-top:1px solid #d4d7da;font-size:11px}
      #tpAnnualDialog progress{width:100%;height:8px;display:block;margin:0;border:0}
      #tpAnnualMatch{padding:12px 16px;border-bottom:1px solid #aeb5ba;max-height:40vh;overflow:auto;background:#f5f8fa}
      #tpAnnualMatch h3{margin:0;font-size:14px}#tpAnnualMatch p{margin:8px 0}
      #tpAnnualMatch label{margin:8px 0 2px;align-items:flex-start;overflow-wrap:anywhere}
      #tpAnnualMatch .tpMatchWarning{font-size:12px;color:#626a70}
      #tpAnnualMatch .tpMatchSave{background:#69ad2f;color:white;border-color:#559a25}
      @media(max-width:600px){
        #tpAnnualDialog{width:calc(100vw - 12px)}#tpAnnualDialog header,#tpAnnualDialog .tpAnnualControls{padding:10px}
        #tpAnnualDialog thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
        #tpAnnualDialog tbody{display:block}#tpAnnualDialog tbody tr{display:grid;grid-template-columns:1fr 1fr;border-bottom:1px solid #b5b8bb}
        #tpAnnualDialog td{display:block;padding:8px;min-width:0;border:0}#tpAnnualDialog td:first-child,#tpAnnualDialog td:last-child{grid-column:1/-1}
        #tpAnnualDialog td::before{content:attr(data-label);display:block;font-weight:600;margin-bottom:4px}
      }
    `;
    document.head.appendChild(style);
  }

  let closeAnnualAuthorizationUI = null;
  function openAnnualAuthorizationUI(snapshot, options = {supervision:true}) {
    if (closeAnnualAuthorizationUI?.() === false) return document.getElementById('tpAnnualDialog');
    snapshot = {...snapshot,rows:snapshot.rows.slice()};
    injectAnnualAuthorizationStyles();
    const dialog = document.createElement('dialog'); dialog.id = 'tpAnnualDialog';
    dialog.setAttribute('aria-labelledby','tpAnnualTitle');
    dialog.innerHTML = `<header><h2 id="tpAnnualTitle">Autorisationskontrol</h2><button type="button" id="tpAnnualClose" aria-label="Luk kontrollen" title="Luk kontrollen">&times;</button></header>
      <div class="tpAnnualControls"><label><input type="checkbox" id="tpAnnualSupervision" disabled>Medtag offentligt tilsyn og begrænsninger</label><button type="button" id="tpAnnualPause" disabled>Pause</button><button type="button" id="tpAnnualStop" disabled>Stop</button></div>
      <p class="tpAnnualSummary" id="tpAnnualScope"></p><p class="tpAnnualSummary" id="tpAnnualStatus" role="status" aria-live="polite"></p><progress id="tpAnnualProgress" value="0" max="1" aria-label="Kontrollerede vikarer"></progress>
      <div id="tpAnnualMatchHost"></div>
      <div class="tpAnnualTable"><table><thead><tr><th>Vikar</th><th>Identitet / gyldighed</th><th>Offentligt tilsyn / begrænsninger</th><th>Register</th></tr></thead><tbody></tbody></table></div>
      <section id="tpAnnualReport" hidden aria-label="Slutrapport"></section>
      <footer>Tomme attestkommentarer udfyldes ved entydigt fuldt match. Gennemførte kontroller får et dateret kontrolnotat i Autorisationsbevis; eksisterende noter bevares. Ingen årslister ændres. Undgå samtidig attestredigering. Resultater slettes ved lukning; gemte oplysninger bevares. Ikke alle tilsynsforhold offentliggøres; ingen automatisk godkendelse.</footer>`;
    document.body.appendChild(dialog);
    const control = id => dialog.querySelector('#tpAnnual' + id);
    control('Supervision').checked = options.supervision === true;
    const eligible = snapshot.rows.filter(row => row.active && row.professionCodes.length);
    control('Scope').textContent = snapshot.listLabel + ': ' + eligible.length + ' aktive SSA/SPL af ' + snapshot.total + ' på den filtrerede liste. ' + (snapshot.total - eligible.length) + ' udeladt.';
    control('Status').textContent = 'Klar til kontrol';
    control('Progress').max = Math.max(1,eligible.length);
    const body = dialog.querySelector('tbody'), cells = [];
    for (const row of eligible) {
      const tr = document.createElement('tr');
      for (const label of ['Vikar','Identitet / gyldighed','Offentligt tilsyn / begrænsninger','Register']) {
        const cell = document.createElement('td'); cell.dataset.label = label; tr.appendChild(cell);
      }
      const link = document.createElement('a'); link.textContent = row.name;
      link.href = '/index.php?page=showvikaroplysninger&vikar_id=' + row.id + '#kompetencer';
      link.target = '_blank'; link.rel = 'noopener noreferrer'; tr.cells[0].appendChild(link);
      tr.cells[1].textContent = 'Afventer'; tr.cells[2].textContent = 'Ikke undersøgt';
      body.appendChild(tr); cells.push(tr.cells);
    }
    let run = null, runTask = Promise.resolve(), rendered = 0, closed = false, scopeInvalid = false, finishedAt = null, dismissMatch = null, uncertainWrite = false, autoWritePending = false, autoSavedCount = 0;
    const renderedResults = [], reviewButtons = [];
    const clearRows = () => {
      uncertainWrite ||= autoWritePending || !!dismissMatch?.pendingWrite?.();
      dismissMatch?.(); dismissMatch=null; renderedResults.length=0; reviewButtons.length=0;
      for (const rowCells of cells) for (const cell of rowCells) cell.replaceChildren();
      cells.length = 0; eligible.length = 0; body.replaceChildren();
      control('Report').replaceChildren(); control('Report').hidden = true;
      if (snapshot) snapshot.rows.length = 0;
      snapshot = null;
    };
    const sameScope = () => {
      if (closed || scopeInvalid) return false;
      let reason = 'account';
      try {
        if (annualAccountIdentity(document) === snapshot.account) {
          reason = 'list';
          if (annualListFingerprint(document) === snapshot.fingerprint) return true;
        }
      } catch (_) {}
      scopeInvalid = true; run?.invalidate(reason); return false;
    };
    const stopLabels = {
      account:'Kontoen er ændret eller kan ikke bekræftes.', list:'Listen eller dens filter er ændret.',
      deadline:'Tidsgrænsen på én time er nået.', manual:'Du har stoppet kontrollen.',
      profile:'Profilens oplysninger kunne ikke bekræftes.', limit:'Grænsen for antal opslag er nået.',
      timeout:'Et opslag overskred svartiden.', network:'Forbindelsen blev afbrudt.',
      pressure:'Registeret bad om en længere pause. Prøv senere.', server:'Serveren afviste et opslag.',
      scope:'Grundlaget for kontrollen har ændret sig.', changed:'Profilen eller attesten har ændret sig.',
      source:'Svaret kunne ikke kontrolleres sikkert.', save:'Uafklaret gemning. Kontrollér attesten først.'
    };
    const loggedStops = new Set();
    function stopDescription(current) {
      const cause = current?.stopReason;
      if (!Object.hasOwn(stopLabels,cause)) return '';
      if (!loggedStops.has(cause)) {
        loggedStops.add(cause);
        try { diagnostics.record('authorization','finish',{annualStop:cause},true); } catch (_) {}
      }
      return ' ' + stopLabels[cause];
    }
    const stateLabels = {running:'Kontrol i gang',paused:'Sat på pause',complete:'Kørslen er afsluttet; gennemgå resultaterne',
      stopped:'Stoppet. Resterende vikarer er ikke kontrolleret',failed:'Stoppet ved kilde- eller netværksfejl. Aktuel og resterende vikarer kræver ny kontrol',busy:'En anden fane kører allerede en kontrol'};
    const invalidStatus = () => 'Kontrolgrundlaget (liste, profil eller konto) er ændret eller kunne ikke bekræftes. Resultater er ryddet. Luk og åbn kontrollen igen.' +
      (autoSavedCount ? ' ' + autoSavedCount + ' tomme attestkommentarer blev gemt og genlæst før afbrydelsen.' : '') +
      (uncertainWrite ? ' En gemning var allerede sendt; udfaldet er uafklaret. Kontrollér attesten i den oprindelige konto før et nyt forsøg.' : '');
    const render = current => {
      if (closed) return;
      if (current.state === 'invalidated') {
        scopeInvalid = true; clearRows();
        control('Status').textContent = invalidStatus() + stopDescription(run);
        control('Pause').disabled = true; control('Stop').disabled = true;
        control('Progress').value = 0;
        return;
      }
      const active = ['running','paused'].includes(current.state);
      const disableReview = !!dismissMatch || uncertainWrite;
      for(const button of reviewButtons) if (button.disabled !== disableReview) button.disabled=disableReview;
      control('Pause').disabled = !active; control('Stop').disabled = !active;
      control('Pause').textContent = current.state === 'paused' ? 'Fortsæt' : 'Pause';
      let progressText = (stateLabels[current.state] || '') + ' · ' + current.current + ' / ' + eligible.length;
      progressText += stopDescription(current);
      if (current.reviewing) progressText += ' · Behandler manuelt match';
      if (uncertainWrite || (!active && autoWritePending)) progressText += ' En gemning var allerede sendt; udfaldet er uafklaret. Kontrollér attesten før et nyt forsøg.';
      if (control('Status').textContent !== progressText) control('Status').textContent = progressText;
      control('Progress').value = current.current;
      for(let index=0;index<current.results.length;index++) {
        const result=current.results[index],rowCells=cells[index];
        if(renderedResults[index]===result)continue;
        renderedResults[index]=result;rendered=Math.max(rendered,index+1);
        for(let j=1;j<4;j++){rowCells[j].replaceChildren();rowCells[j].className='';}
        const labels = {valid:'Gyldig i registeret',temporary:'Midlertidig autorisation',invalid:'Ikke gyldig i registeret',unknown:'Gyldighed uafklaret','manual-id':'Attest-ID kræver manuel kontrol','manual-identity':'Navneafvigelse: bekræft manuelt','manual-conflict':'Afvist match: kontrollér attest og profil','manual-profile':'Profil / faggrupper kræver manuel kontrol','manual-save-unknown':'Gemning uafklaret: kontrollér attesten og start kontrollen igen'};
        rowCells[1].textContent = labels[result.state] || 'Kræver manuel kontrol';
        rowCells[1].className = result.state === 'valid' ? 'tpAnnualValid' : 'tpAnnualReview';
        if(['manual-confirmed','saved-confirmation'].includes(result.identity)){
          const confirmed=document.createElement('small');confirmed.textContent=result.identity==='manual-confirmed'?'Bekræftet manuelt · gemt på vikaren':'Tidligere personkobling · genkontrolleret';rowCells[1].appendChild(confirmed);
        }
        if(result.certificateSaved==='automatic'){
          const saved=document.createElement('small');saved.textContent='Indsat automatisk i tom attest · genlæst';rowCells[1].appendChild(saved);
        }
        if(result.checkNoteSaved){
          const note=document.createElement('small');note.textContent='Seneste kontrol gemt i Autorisationsbevis';rowCells[1].appendChild(note);
        }
        if(result.identity==='attest-match'){
          const match=document.createElement('small');match.textContent='Attest-ID · fornavn og efternavn matcher';rowCells[1].appendChild(match);
        }
        if(['manual-id','manual-identity'].includes(result.state)){
          const review=document.createElement('button');review.type='button';review.textContent='Gennemgå match';review.disabled=!!dismissMatch || uncertainWrite;reviewButtons.push(review);rowCells[1].appendChild(review);
          review.addEventListener('click',()=>{
            if(dismissMatch || uncertainWrite || !sameScope() || !['running','paused','complete','stopped','failed'].includes(run?.state))return;
            dismissMatch=showAnnualConfirmation(control('MatchHost'),snapshot,eligible[index],run.results[index],run.mode,manualRequest,sameScope,result=>{
              if(!sameScope())return;run.results[index]=result;
              if(result.state==='manual-save-unknown'){uncertainWrite=true;run.stop('save');}
              render(run);
            },()=>{dismissMatch=null;if(!closed && !scopeInvalid){render(run);(review.isConnected?review:rowCells[0].querySelector('a'))?.focus();}},executeReview);
            for(const button of reviewButtons)button.disabled=true;
          });
        }
        if (result.registerName && result.identity !== 'exact') {
          const name = document.createElement('small'); name.textContent = 'Register: ' + result.registerName; rowCells[1].appendChild(name);
        }
        const supervision = annualSupervisionResultState(result);
        const extras = {'none-published':'Ingen bemærkninger',published:'Oplysninger fundet: gennemgå manuelt',unknown:'Kunne ikke bekræftes',excluded:'Fravalgt: ikke undersøgt','not-checked':'Ikke undersøgt'};
        rowCells[2].textContent = extras[supervision] || 'Ikke undersøgt';
        rowCells[2].className = supervision === 'none-published' ? 'tpAnnualValid' : 'tpAnnualReview';
        if (supervision === 'none-published') {
          const scope = document.createElement('small'); scope.textContent = 'I det offentlige register'; rowCells[2].appendChild(scope);
        }
        for (const item of result.items || []) {
          const detail = document.createElement('details'), title = document.createElement('summary'), text = document.createElement('p');
          title.textContent = item.title; text.textContent = item.text; detail.append(title,text); rowCells[2].appendChild(detail);
        }
        if (result.authorizationId) {
          const link = document.createElement('a'); link.textContent = result.authorizationId + ' ↗';
          link.href = buildAuthorizationRegisterURL({AuthorizationID:result.authorizationId});
          link.target = '_blank'; link.rel = 'noopener noreferrer'; rowCells[3].appendChild(link);
          const date = document.createElement('small'); date.textContent = 'Udstedt ' + formatAuthorizationDate(result.authorizationDate); rowCells[3].appendChild(date);
          if (result.checkedAt) { const at = document.createElement('small'); at.textContent = 'Opslag ' + new Date(result.checkedAt).toLocaleString('da-DK'); rowCells[3].appendChild(at); }
        }
      }
      if (['stopped','failed','busy'].includes(current.state)) {
        for (let i=rendered;i<cells.length;i++) cells[i][1].textContent = 'Ikke kontrolleret';
      }
      if (['complete','stopped','failed'].includes(current.state)) {
        finishedAt ||= new Date().toLocaleString('da-DK');
        const stats = summarizeAnnualAuthorization(current,eligible.length), report = control('Report');
        report.replaceChildren(); report.hidden = false;
        report.dataset.phase = current.state;
        const title = document.createElement('strong'); title.textContent = current.state === 'complete' ? 'Slutrapport' : 'Delrapport: kørslen blev afbrudt'; report.appendChild(title);
        const lines = [snapshot.listLabel + ' · ' + finishedAt,
          'Behandlede: ' + stats.processed + ' af ' + eligible.length + ' · Ikke kontrolleret: ' + stats.remaining + ' · Udeladt: ' + current.excluded,
          'Gyldige: ' + stats.valid + ' · Midlertidige: ' + stats.temporary + ' · Ikke gyldige: ' + stats.invalid + ' · Uafklarede / manuelt match: ' + stats.manual,
          'Bekræftet manuelt og gemt: ' + stats.confirmed,
          'Indsat automatisk i tom attest: ' + Math.max(autoSavedCount,stats.automaticallySaved) +
            ' · Heraf med uafsluttet kontrol: ' + Math.max(0,autoSavedCount-stats.automaticallySaved),
          current.mode.supervision ? 'Offentligt tilsyn: Ingen bemærkninger: ' + stats.noPublished + ' · Fund: ' + stats.findings + ' · Uafklaret / ikke undersøgt: ' + stats.extraUnknown : 'Offentligt tilsyn og begrænsninger er fravalgt og ikke undersøgt.',
          'Manuel opfølgning: ' + stats.followup + ' af de behandlede. Ingen automatisk godkendelse.'];
        if (current.stopReason) lines.splice(1,0,stopDescription(current).trim());
        // A manual review can become uncertain after the batch itself completed.
        // Keep its original terminal state and separately warn about the write.
        if (uncertainWrite && current.stopReason !== 'save') {
          lines.splice(1,0,stopDescription({stopReason:'save'}).trim());
        }
        for (const line of lines) {const p = document.createElement('p'); p.textContent = line; report.appendChild(p);}
      }
    };
    const manualRequest=createAnnualAuthorizationRequests(() => !uncertainWrite && sameScope(),() => run?.stop('pressure'));
    const executeReview=async(action,signal)=>{
      if(uncertainWrite)throw new Error('TP_ANNUAL_SAVE_UNKNOWN');
      if (['running','paused'].includes(run?.state)) return run.review(action,signal);
      // The last row may already be rendered while the batch is still releasing its lock.
      await runTask;
      if(signal.aborted || uncertainWrite || !sameScope())throw new Error('TP_ANNUAL_SCOPE');
      return navigator.locks.request('tpAnnualAuthorizationV1',{ifAvailable:true},async lock=>{
        if(!lock)throw new Error('TP_ANNUAL_BUSY');
        if(signal.aborted || uncertainWrite || !sameScope())throw new Error('TP_ANNUAL_SCOPE');
        return action(signal);
      });
    };
    const trackAutomaticWrite = (state,kind) => {
      if (state === 'verified' && autoWritePending && kind !== 'note') autoSavedCount++;
      autoWritePending = state === 'started';
      if (state === 'unknown') uncertainWrite = true;
      if (run && !closed) render(run);
    };
    const canStart = eligible.length > 0 && snapshot.total <= 300 && !!navigator.locks?.request && annualTransportSupported();
    if (!navigator.locks?.request) control('Status').textContent = 'Browseren understøtter ikke sikker flerfanekontrol';
    else if (!annualTransportSupported()) control('Status').textContent = 'Opdatér Tampermonkey til version 5.4 eller nyere før årskontrollen';
    else if (snapshot.total > 300) control('Status').textContent = 'Højst 300 listeposter pr. kørsel. Afgræns listen først.';
    else if (!eligible.length) control('Status').textContent = 'Ingen aktive SSA/SPL på den valgte, filtrerede liste.';
    control('Pause').addEventListener('click',() => run?.state === 'paused' ? run.resume() : run?.pause());
    control('Stop').addEventListener('click',() => run?.stop());
    const expire = () => {
      if (closed || sameScope()) return;
      run?.dispose(); clearRows();
      control('Pause').disabled = true; control('Stop').disabled = true;
      control('Status').textContent = invalidStatus() + stopDescription(run);
    };
    const timer = setInterval(expire,1000);
    document.addEventListener('change',expire,true);
    document.addEventListener('input',expire,true);
    const cleanup = event => {
      if (closed) return;
      if(event?.type !== 'pagehide' && (uncertainWrite || autoWritePending || dismissMatch?.pendingWrite?.()) &&
        !window.confirm('Gemningen er sendt, men udfaldet er endnu ukendt. Kontrollér attesten på profilen før et nyt forsøg. Luk alligevel?'))return false;
      closed = true; run?.dispose(); clearRows(); clearInterval(timer); document.removeEventListener('change',expire,true);
      document.removeEventListener('input',expire,true);
      window.removeEventListener('pagehide',cleanup); dialog.close(); dialog.remove();
      if (closeAnnualAuthorizationUI === cleanup) closeAnnualAuthorizationUI = null;
      document.getElementById('tpAnnualButton')?.focus();
    };
    closeAnnualAuthorizationUI = cleanup;
    control('Close').addEventListener('click',cleanup);
    window.addEventListener('pagehide',cleanup);
    dialog.addEventListener('cancel',event => {event.preventDefault(); cleanup();});
    dialog.addEventListener('close',cleanup,{once:true});
    dialog.showModal(); control('Close').focus();
    if (canStart && sameScope()) {
      run = createAnnualAuthorizationRun(snapshot,{supervision:options.supervision === true},{
        lock:fn => navigator.locks.request('tpAnnualAuthorizationV1',{ifAvailable:true},lock => fn(!!lock)),
        check:sameScope,process:createAnnualAuthorizationProcessor(snapshot,sameScope,trackAutomaticWrite,manualRequest),changed:render
      });
      runTask=run.start();
    } else expire();
    return dialog;
  }

  let annualPreparation = null;
  function initAnnualAuthorization() {
    if (new URL(location.href).searchParams.get('page') !== 'vikarlist' || document.getElementById('tpAnnualButton')) return;
    const field = document.getElementById('misc_22');
    if (!field) return;
    injectAnnualAuthorizationStyles();
    const button = document.createElement('button'); button.id = 'tpAnnualButton'; button.type = 'button';
    button.textContent = 'Kontrollér autorisationer';
    const choices = document.createElement('label'); choices.id = 'tpAnnualListOptions';
    const supervision = document.createElement('input'); supervision.type = 'checkbox';
    supervision.id = 'tpAnnualListSupervision'; supervision.defaultChecked = true; supervision.checked = true;
    choices.append(supervision,document.createTextNode('Medtag offentligt tilsyn og begrænsninger'));
    const status = document.createElement('span'); status.id = 'tpAnnualPreparationStatus'; status.setAttribute('role','status');
    status.style.cssText = 'display:block;font-size:12px;max-width:300px';
    field.parentElement.append(choices,button,status);
    button.addEventListener('click',async () => {
      if (button.disabled) return;
      annualPreparation?.abort();
      const preparation = new AbortController(); annualPreparation = preparation;
      const cancel = () => preparation.abort();
      let account = '';
      const checkAccount = () => {
        if (account && account !== annualAccountIdentity(document)) cancel();
      };
      const form = field.form;
      form?.addEventListener('input',cancel,true); form?.addEventListener('change',cancel,true); form?.addEventListener('reset',cancel,true);
      document.addEventListener('change',checkAccount,true);
      window.addEventListener('pagehide',cancel);
      const mode = {supervision:supervision.checked};
      button.disabled = true; supervision.disabled = true; status.textContent = 'Henter hele den valgte liste…';
      try {
        if (!field.value.trim()) throw new Error('TP_ANNUAL_LIST_NOT_SELECTED');
        const first = readAnnualListScope(document);
        account = annualAccountIdentity(document);
        if (!account) throw new Error('TP_ANNUAL_ACCOUNT');
        const html = await annualAuthorizationRequest('list',first.fingerprint,preparation.signal);
        const snapshot = readAnnualListResponse(html,first);
        const second = readAnnualListScope(document);
        if (preparation.signal.aborted || annualPreparation !== preparation || !button.isConnected ||
          JSON.stringify(first) !== JSON.stringify(second) || account !== annualAccountIdentity(document)) throw new Error('TP_ANNUAL_SCOPE');
        if (snapshot.total > 300) throw new Error('TP_ANNUAL_LIMIT');
        status.textContent = '';
        openAnnualAuthorizationUI({...snapshot,account},mode);
      } catch (error) {
        const code = error?.code || error?.message;
        if (preparation.signal.aborted || code === 'TP_ANNUAL_SCOPE') status.textContent = 'Listen eller kontoen blev ændret under hentningen. Vælg liste, og start kontrollen igen.';
        else if (code === 'TP_ANNUAL_LIST_NOT_SELECTED') status.textContent = 'Vælg en kontrolliste først.';
        else if (code === 'TP_ANNUAL_LIMIT') status.textContent = 'Højst 300 listeposter pr. kørsel. Afgræns listen først.';
        else if (code === 'TP_ANNUAL_ACCOUNT') status.textContent = 'Kontroller login i Temponizer, og genindlæs siden.';
        else if (code === 'ANNUAL_LIST_SOURCE_INVALID') status.textContent = 'Listevalget kunne ikke læses sikkert. Genindlæs siden, og vælg listen igen.';
        else if (code === 'ANNUAL_LIST_RESPONSE_INVALID') status.textContent = 'Temponizer returnerede ikke en komplet, genkendelig liste. Ingen kontrol er startet.';
        else status.textContent = 'Den friske listekontrol kunne ikke gennemføres. Kontrollér forbindelsen, og prøv igen.';
      } finally {
        form?.removeEventListener('input',cancel,true); form?.removeEventListener('change',cancel,true); form?.removeEventListener('reset',cancel,true);
        document.removeEventListener('change',checkAccount,true);
        window.removeEventListener('pagehide',cancel);
        if (annualPreparation === preparation) annualPreparation = null;
        button.disabled = false; supervision.disabled = false;
      }
    });
  }

  function isCprLookupAction(button) {
    if (!(button instanceof HTMLButtonElement)) return false;
    const action = button.getAttribute('onclick') || '';
    return action.includes("jQuery('#navn').val(") ||
      /^edit_google_adress\([^,]+,\s*['"]vikar['"],\s*['"](?:primary|secondary)['"]/.test(action);
  }

  function revealCprLookupActions(root = document) {
    const popup = document.getElementById('popup_master_util_loading_content');
    if (!popup) return 0;

    const candidates = [];
    if (root instanceof HTMLButtonElement) candidates.push(root);
    if (root?.querySelectorAll) candidates.push(...root.querySelectorAll('button[onclick]'));

    let revealed = 0;
    for (const button of new Set(candidates)) {
      if (!popup.contains(button) || !isCprLookupAction(button)) continue;
      const wrapper = button.parentElement;
      if (!wrapper || wrapper.classList.contains('tp-cpr-lookup-action')) continue;
      wrapper.classList.add('tp-cpr-lookup-action');
      revealed += 1;
    }
    return revealed;
  }

  function initCprLookupActions() {
    const page = new URL(globalThis.location.href).searchParams.get('page');
    if (page !== 'showvikaroplysninger') return;

    if (!document.getElementById('tpCprLookupActionStyles')) {
      const style = document.createElement('style');
      style.id = 'tpCprLookupActionStyles';
      style.textContent = `
        #popup_master_util_loading_content .tp-cpr-lookup-action {
          display: block !important;
          margin: 6px auto 0;
          text-align: center;
        }
      `;
      document.head.appendChild(style);
    }

    if (document.documentElement.dataset.tpCprWatcherReady === 'true') return;
    document.documentElement.dataset.tpCprWatcherReady = 'true';
    let observedPopup = null;
    const observer = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) revealCprLookupActions(node);
      }
    });
    const attach = () => {
      const popup = document.getElementById('popup_master_util_loading_content');
      if (popup === observedPopup) return;
      observer.disconnect();
      observedPopup = popup;
      if (!popup) return;
      popup.dataset.tpCprActionsReady = 'true';
      revealCprLookupActions(popup);
      observer.observe(popup, { childList: true, subtree: true });
    };
    attach();
    new MutationObserver(attach).observe(document.documentElement, { childList: true, subtree: true });
  }

  function parseCallRegistrationTarget(onclickValue) {
    const match = String(onclickValue || '').match(
      /\bRingVikarOp\(\s*['"]?(\d+)['"]?\s*,\s*['"]?(\d+)['"]?\s*\)/
    );
    if (!match) return null;
    return { vikarId: match[1], vagtId: match[2] };
  }

  function injectQuickNoAnswerStyles() {
    if (document.getElementById('tpQuickNoAnswerStyles')) return;
    const style = document.createElement('style');
    style.id = 'tpQuickNoAnswerStyles';
    style.textContent = `
      .tp-quick-no-answer-cell {
        position: relative !important;
        overflow: visible !important;
      }
      .tp-quick-no-answer-menu {
        position: fixed;
        left: 0;
        top: 0;
        right: auto;
        bottom: auto;
        z-index: 10020;
        display: block;
        min-width: 98px;
        padding: 3px;
        background: #ffffff;
        border: 1px solid #aeb8bf;
        border-radius: 4px;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.2);
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        transform: translateX(4px);
        transition: opacity 80ms ease, transform 80ms ease, visibility 80ms ease;
      }
      .tp-quick-no-answer-cell:hover > .tp-quick-no-answer-menu,
      .tp-quick-no-answer-cell.tp-quick-no-answer-open > .tp-quick-no-answer-menu,
      .tp-quick-no-answer-cell:focus-within > .tp-quick-no-answer-menu {
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
        transform: translateX(0);
      }
      .tp-quick-no-answer-button {
        display: block;
        width: 100%;
        height: 28px;
        margin: 0;
        padding: 0 10px;
        border: 0;
        border-radius: 3px;
        background: #ffffff;
        color: #20272b;
        font: 600 12px/28px Arial, sans-serif;
        letter-spacing: 0;
        text-align: left;
        white-space: nowrap;
        cursor: pointer;
      }
      .tp-quick-no-answer-button + .tp-quick-no-answer-button {
        border-top: 1px solid #e4e8ea;
      }
      .tp-quick-no-answer-button:hover,
      .tp-quick-no-answer-button:focus-visible {
        background: #edf3f6;
        outline: 2px solid #287ca5;
        outline-offset: -2px;
      }
      .tp-quick-no-answer-button:disabled {
        color: #667177;
        cursor: wait;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  // Capture the meaning of this cell when its menu opens, not when it is clicked.
  function quickCallSnapshot(cell) {
    if (!cell.isConnected) return null;
    const links = cell.querySelectorAll(QUICK_NO_ANSWER_LINK_SELECTOR);
    if (links.length !== 1) return null;
    const link = links[0], row = cell.closest('tr');
    const action = link.getAttribute('onclick') || '';
    if (action.match(/\bRingVikarOp\s*\(/g)?.length !== 1) return null;
    const target = parseCallRegistrationTarget(action);
    if (!row || !target || link.closest('td') !== cell) return null;
    const rowWorker = row.id.match(/^row_(\d+)$/)?.[1];
    if (rowWorker && rowWorker !== target.vikarId) return null;
    const phone = document.getElementById('phonediv_' + target.vikarId);
    if (!phone || phone.closest('tr') !== row) return null;
    return {link, row, rowId:row.id, cell, phone, ...target};
  }

  function quickCallStillCurrent(before, button) {
    if (!before || button.closest('td') !== before.cell) return false;
    const after = quickCallSnapshot(before.cell);
    return !!after && ['link','row','rowId','phone','vikarId','vagtId'].every(k => before[k] === after[k]);
  }

  // A list refresh can replace the whole menu before the server replies.
  const pendingQuickCalls = new Map();
  function quickCallKey({vikarId, vagtId}) {
    return String(vikarId).replace(/^0+(?=\d)/, '') + ':' + String(vagtId).replace(/^0+(?=\d)/, '');
  }

  async function submitQuickCallRegistration(target, button, registrationText) {
    const { vikarId, vagtId } = target;
    const text = String(registrationText || '').trim();
    if (!QUICK_CALL_REGISTRATION_OPTIONS.includes(text) || !/^\d+$/.test(vikarId) || !/^\d+$/.test(vagtId)) return;
    const formId = 'registreropkaldvagtid_' + vikarId;
    if (document.getElementById(formId)) {
      showToast('Luk den \u00e5bne telefonregistrering f\u00f8rst.');
      return;
    }

    const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : globalThis;
    if (typeof pageWindow.RegistrerOpkald !== 'function') {
      showToast('Hurtigregistrering er ikke tilg\u00e6ngelig p\u00e5 denne side.');
      return;
    }

    const phoneDiv = document.getElementById('phonediv_' + vikarId);
    const key = quickCallKey(target);
    if (!phoneDiv || button.disabled || pendingQuickCalls.has(key)) return;

    const menuButtons = Array.from(button.closest('.tp-quick-no-answer-menu')?.querySelectorAll('button') || [button]);
    pendingQuickCalls.set(key, menuButtons);
    for (const menuButton of menuButtons) menuButton.disabled = true;
    button.textContent = 'Gemmer...';

    try {
      // Same form and acknowledgement as Temponizer's RegistrerOpkald, without its modal side effects.
      const body = new URLSearchParams({ phonetext: text, page: 'registreropkald', ajax: 'true',
        vagt_avail_id: String(vagtId), vikar_id: String(vikarId) });
      const csrfToken = document.querySelector('meta[name="csrf-token"]')?.content;
      const response = await fetchText(ORIGIN + '/index.php', {
        method: 'POST', requireFull: true, redirect: 'error', headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {})
        }, body: body.toString()
      });
      const parts = response.trim().split(';;;;;;');
      if (parts[0] !== 'succes' || parts[1]?.trim() !== String(vikarId)) throw new Error('Missing registration acknowledgement');
      if (target.cell && !quickCallStillCurrent(target,button)) {
        showDomToast('Vagten har ændret sig\nSvaret gælder det tidligere valg. Kontrollér registreringen i Temponizer.');
        return;
      }
      const icon = document.createElement('img');
      icon.className = 'tp-quick-call-confirmed';
      icon.src = 'images/phone_accept.png';
      icon.alt = 'Opkald registreret';
      phoneDiv.replaceChildren(icon);
    } catch (_) {
      showToast('Registreringen kunne ikke bekræftes. Kontrollér via telefonikonet før du prøver igen.');
    } finally {
      pendingQuickCalls.delete(key);
      for (const menuButton of menuButtons) menuButton.disabled = false;
      button.textContent = text;
    }
  }

  function positionQuickCallRegistrationMenu(cell, menu) {
    const cellRect = cell.getBoundingClientRect();
    const width = menu.offsetWidth || 98;
    const height = menu.offsetHeight || 90;
    const margin = 6;
    let left = cellRect.right + 3;
    let top = cellRect.top + ((cellRect.height - height) / 2);

    if (left + width > globalThis.innerWidth - margin) {
      left = cellRect.left - width - 3;
    }
    left = Math.max(margin, Math.min(left, globalThis.innerWidth - width - margin));
    top = Math.max(margin, Math.min(top, globalThis.innerHeight - height - margin));
    menu.style.left = Math.round(left) + 'px';
    menu.style.top = Math.round(top) + 'px';
  }

  const lazyQuickCells = new WeakSet();
  function prepareQuickCell(event) {
    this.removeEventListener('mouseenter', prepareQuickCell, true);
    this.removeEventListener('focusin', prepareQuickCell, true);
    lazyQuickCells.delete(this);
    decorateQuickNoAnswerLinks(this);
    const menu = this.querySelector('.tp-quick-no-answer-menu');
    if (!event && menu && (this.contains(document.activeElement) || this.matches(':hover'))) positionQuickCallRegistrationMenu(this, menu);
  }

  function decorateQuickNoAnswerLinks(root = document) {
    const finishDiagnostic = diagnostics.begin('html', 100, 'processing');
    const links = [...(root.querySelectorAll?.(QUICK_NO_ANSWER_LINK_SELECTOR) || [])];
    if (root.matches?.(QUICK_NO_ANSWER_LINK_SELECTOR)) links.unshift(root);
    // Only the visited phone cells need menus. Keep small and individually
    // inserted groups eager. Capture before the target handles the first hover.
    if (links.length > 24 && root.tagName !== 'TD') {
      for (const link of links) {
        const cell = link.closest('td');
        if (!cell || link.dataset.tpQuickNoAnswerReady === 'true' || lazyQuickCells.has(cell)) continue;
        lazyQuickCells.add(cell);
        cell.addEventListener('mouseenter', prepareQuickCell, true);
        cell.addEventListener('focusin', prepareQuickCell, true);
        if (cell.contains(document.activeElement) || cell.matches(':hover')) prepareQuickCell.call(cell);
      }
      finishDiagnostic(null,{count:links.length});
      return;
    }
    for (const link of links) {
      if (link.dataset.tpQuickNoAnswerReady === 'true') continue;
      const target = parseCallRegistrationTarget(link.getAttribute('onclick'));
      const cell = link.closest('td');
      if (!target || !cell) continue;

      link.dataset.tpQuickNoAnswerReady = 'true';
      cell.classList.add('tp-quick-no-answer-cell');
      if (cell.querySelector('.tp-quick-no-answer-menu')) continue;

      const menu = document.createElement('div');
      menu.className = 'tp-quick-no-answer-menu';
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', 'Hurtig telefonregistrering');

      let openedFor = quickCallSnapshot(cell);
      const pending = pendingQuickCalls.get(quickCallKey(target));
      for (const registrationText of QUICK_CALL_REGISTRATION_OPTIONS) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'tp-quick-no-answer-button';
        button.textContent = registrationText;
        if (pending) {
          button.disabled = true;
          pending.push(button);
        }
        button.setAttribute('role', 'menuitem');
        button.addEventListener('mousedown', event => event.stopPropagation());
        button.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          if (!quickCallStillCurrent(openedFor, button)) {
            if (document.activeElement === button) button.blur();
            cell.classList.remove('tp-quick-no-answer-open');
            showDomToast('Vagten har ændret sig\nDer er ikke registreret noget. Kontrollér vagten, og åbn menuen igen.');
            return;
          }
          submitQuickCallRegistration(openedFor, button, registrationText);
        });
        menu.appendChild(button);
      }
      cell.appendChild(menu);

      let hideTimer = null;
      const showMenu = () => {
        if (hideTimer) clearTimeout(hideTimer);
        hideTimer = null;
        positionQuickCallRegistrationMenu(cell, menu);
        cell.classList.add('tp-quick-no-answer-open');
      };
      const hideMenuSoon = () => {
        if (hideTimer) clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
          hideTimer = null;
          cell.classList.remove('tp-quick-no-answer-open');
        }, 50);
      };
      cell.addEventListener('mouseenter', () => {
        if (!cell.classList.contains('tp-quick-no-answer-open') && !menu.contains(document.activeElement)) {
          openedFor = quickCallSnapshot(cell);
        }
        showMenu();
      });
      cell.addEventListener('focusin', event => {
        if (!menu.contains(event.target) && !cell.contains(event.relatedTarget) && !cell.matches(':hover')) {
          openedFor = quickCallSnapshot(cell);
          positionQuickCallRegistrationMenu(cell, menu);
        }
      });
      cell.addEventListener('mouseleave', hideMenuSoon);
      menu.addEventListener('mouseenter', showMenu);
      menu.addEventListener('mouseleave', hideMenuSoon);
      menu.addEventListener('focusin', showMenu);
      menu.addEventListener('focusout', hideMenuSoon);
    }
    finishDiagnostic(null,{count:links.length});
  }

  function initQuickNoAnswer() {
    injectQuickNoAnswerStyles();
    decorateQuickNoAnswerLinks();

    const observer = new MutationObserver(records => {
      const roots = new Set();
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType === 1 && node.isConnected && !node.closest('.tp-quick-no-answer-menu')) roots.add(node);
      }
      // Inspect only new subtrees, once per batch; text/status changes need no rescan.
      for (const root of roots) {
        let parent = root.parentElement;
        while (parent && !roots.has(parent)) parent = parent.parentElement;
        if (!parent) decorateQuickNoAnswerLinks(root);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
  let pollingStarted = false, runtimeStarted = false;

  // This optional clock only receives a delay and returns a single tick.
  // One outstanding wake-up, no credentials, no network and no queue of missed ticks.
  function createHiddenPollClock(wake, nextDelay) {
    let worker = null, unavailable = false;
    function stop() {
      const current = worker;
      worker = null;
      current?.terminate();
    }
    function fail() {
      unavailable = true;
      stop();
    }
    function arm() {
      try { worker.postMessage(Math.max(1, Math.ceil(nextDelay()))); }
      catch (_) { fail(); }
    }
    function sync(enabled) {
      if (!enabled) return stop();
      if (worker || unavailable || typeof Worker !== 'function') return;
      let url;
      try {
        const source = 'onmessage = e => setTimeout(() => postMessage(1), e.data)';
        url = URL.createObjectURL(new Blob([source], {type:'text/javascript'}));
        const active = worker = new Worker(url);
        active.onerror = event => {
          if (worker !== active) return;
          event.preventDefault();
          fail();
        };
        active.onmessage = event => {
          if (worker !== active || event.data !== 1) return;
          try { wake(); } catch (_) { fail(); }
          if (worker === active) arm();
        };
        arm();
      } catch (_) { fail(); }
      finally { if (url) URL.revokeObjectURL(url); }
    }
    return {sync,stop};
  }

  function startPolling() {
    if (pollingStarted) return;
    pollingStarted = true;
    if (!runtimeGuard.run('storage', assertRuntimeStorage)) return;
    runtimeGuard.run('phone', ensureIncomingCallQueueState);
    const actions = {
      phone:pollIncomingCalls, messages:pollMessages, interest:pollInterest,
      mail:scheduleMailRead, push:drainNotificationOutbox
    };
    const time = () => performance.now();
    const started = time();
    const periods = {phone:TP_CALL_QUEUE.pollMs,mail:TP_MAIL_PUSH.pollMs};
    const firstMail = periods.mail - periods.phone / 2;
    const due = {phone:started+periods.phone,mail:started+firstMail};
    let suspended = false, lastHeartbeat = started, lastWake = -Infinity;
    // Move one existing slot forward, never add a poll. A third 12s timeout
    // will still cover the following two 5s slots, even at the earliest start.
    function phoneRecoveryClock() {
      function recover(current) {
        const planned = due.phone, remaining = planned-time();
        if (suspended || recover!==recoverPhone || remaining<500 || remaining>3100) return;
        setTimeout(() => {
          const left = planned-time();
          if (suspended || recover!==recoverPhone || due.phone!==planned ||
              left<250 || left>1500 || !current()) return;
          advance('phone',planned);
          check('phone','recovery',planned);
        }, Math.max(250,Math.ceil(remaining-1500)));
      }
      return recover;
    }
    let recoverPhone = phoneRecoveryClock();
    function check(name, reason, planned = null, leader) {
      if (suspended) return;
      if (name==='phone' || name==='mail') {
        diagnostics.pollTick?.(name,planned,reason,leader);
      }
      if (name==='phone' && (reason==='timer' || reason==='worker')) {
        return runtimeGuard.run(name,() => pollIncomingCalls(recoverPhone));
      }
      return runtimeGuard.run(name,name==='mail'
        ? () => scheduleMailRead(reason==='timer'||reason==='worker'?'routine':reason==='takeover'?'leader':reason)
        : actions[name]);
    }
    // Both clocks claim the same due time before running any asynchronous work.
    // Preserve the phase after a long pause instead of replaying missed checks.
    function advance(name, t) {
      const period = periods[name];
      due[name] += period * Math.max(1,1+Math.floor((t-due[name])/period));
    }
    function tick(name, reason) {
      const t = time(), planned = due[name];
      if (suspended || t+(reason==='timer'?10:0)<planned) return;
      advance(name,t);
      check(name,reason,planned);
    }
    function checkAll(reason,leader) {
      recoverPhone = phoneRecoveryClock();
      const t = time();
      for (const name of Object.keys(actions)) {
        const planned = Object.hasOwn(due,name) && due[name]<=t ? due[name] : null;
        if (planned!==null) advance(name,t);
        check(name,reason,planned,leader);
      }
    }
    const hiddenClock = createHiddenPollClock(() => {
      if (suspended || !document.hidden || !isLeader()) return hiddenClock.stop();
      if (time()-lastHeartbeat >= HEARTBEAT_MS) {
        lastHeartbeat = time();
        if (!runtimeGuard.run('leadership',heartbeatLeadership)) return hiddenClock.stop();
      }
      tick('phone','worker');
      tick('mail','worker');
      runtimeGuard.run('mail',flushDueMailRead);
    }, () => Math.min(due.phone,due.mail)-time());
    const syncClock = () => hiddenClock.sync(!suspended && document.hidden && isLeader());
    checkAll('startup',runtimeGuard.run('leadership', heartbeatLeadership));
    syncClock();
    runtimeGuard.run('weeklyReport', () => initWeeklyReport({startup:true}));

    setInterval(() => {
      if (suspended) return;
      runtimeGuard.run('phone',refreshPhoneFocus);
      const wasLeader = runtimeGuard.run('leadership', isLeader);
      lastHeartbeat = time();
      const leaderNow = runtimeGuard.run('leadership', heartbeatLeadership);
      if (!wasLeader && leaderNow) checkAll('takeover',leaderNow);
      syncClock();
    }, HEARTBEAT_MS);
    setInterval(() => tick('phone','timer'), periods.phone);
    setInterval(() => check('messages','timer'), MESSAGE_POLL_MS);
    setInterval(() => check('interest','timer'), INTEREST_POLL_MS);
    // A throttled first callback must not shift all subsequent mail checks.
    function scheduleMailTimer() {
      const ms = suspended ? periods.mail : Math.max(1,Math.ceil(due.mail-time()));
      tpMailPushTimer = setTimeout(() => {
        try { tick('mail','timer'); }
        finally { scheduleMailTimer(); }
      },ms);
    }
    scheduleMailTimer();
    setInterval(() => check('push','timer'), 5000);

    function wake(reason) {
      if (suspended) return;
      const t = time();
      const before = runtimeGuard.run('leadership',isLeader);
      const leader = runtimeGuard.run('leadership',() => document.hidden ? heartbeatLeadership() : tryBecomeLeader(true));
      syncClock();
      // A restored page can report resume, pageshow and visibility in one turn.
      if (reason!=='online' && t-lastWake<250 && before && leader) return;
      lastWake = t;
      checkAll(reason,leader);
    }
    window.addEventListener('online', () => wake('online'));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        recoverPhone = phoneRecoveryClock();
        runtimeGuard.run('leadership', () => { if (!suspended && isLeader()) writeLeadership(); });
        syncClock();
        return;
      }
      wake('visible');
    });
    function suspend() {
      suspended = true;
      recoverPhone = phoneRecoveryClock();
      hiddenClock.stop();
    }
    function restore() {
      if (!suspended) return;
      suspended = false;
      wake('resume');
    }
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', event => { if (event.persisted) restore(); });
    document.addEventListener('freeze', suspend);
    document.addEventListener('resume', restore);

    window.addEventListener('beforeunload', () => {
      const leader = getLeader();
      if (leader?.id === TAB_ID) {
        try { localStorage.removeItem(LEADER_KEY); } catch (_) {}
      }
    });
  }

  function startRuntime() {
    if (runtimeStarted) return;
    runtimeStarted = true;
    runtimeGuard.run('diagnostics', () => diagnostics.init());
    const receiver = runtimeGuard.run('receiver', initIncomingCallReceiver);
    if (receiver || runtimeGuard.failures().some(item => item.label === runtimeFeatures.receiver)) return;
    runtimeGuard.run('migration', migrateUserKeyToGM);
    runtimeGuard.run('broadcast', initToastBroadcast);
    runtimeGuard.run('outgoing', initOutgoingCallTracking);
    runtimeGuard.run('panel', injectUI);
    runtimeGuard.run('links', initWorkerProfileDeepLinks);
    runtimeGuard.run('authorization', initAuthorizationLookup);
    runtimeGuard.run('annualAuthorization', initAnnualAuthorization);
    runtimeGuard.run('cpr', initCprLookupActions);
    runtimeGuard.run('hover', initWorkerProfileHover);
    runtimeGuard.run('profileCompletion', initProfileCompletion);
    runtimeGuard.run('quick', initQuickNoAnswer);
    runtimeGuard.run('phone', initIncomingCallFocus);
    startPolling();
    runtimeGuard.run('sharing', () => diagnosticSharing.init());
    paintRuntimeWarning();
  }
  const TEST_API = Object.freeze({
    createSingleAuthorizationNoteContext, persistSingleAuthorizationNote, saveAuthorizationCheckedNote,
    buildAuthorizationCheckedComment, runAuthorizationLookup,
    createAnnualAuthorizationRun,
    createAnnualAuthorizationProcessor,
    prepareAnnualConfirmation,
    readAnnualConfirmation,
    buildAnnualConfirmationComment,
    annualAuthorizationRequest,
    readAnnualListSnapshot,
    readAnnualProfileHTML,
    parseAnnualCertificateHTML,
    parseAnnualAuthorizationIds,
    validateAnnualAuthorizationRecord,
    parseAnnualRegisterSearch,
    parseAnnualSupervisionHTML,
    openAnnualAuthorizationUI,
    initAnnualAuthorization,
    createRuntimeSupervisor,
    runtimeGuard,
    diagnostics,
    eventJournal,
    diagnosticSharing,
    TP_VERSION,
    parseNullableCount,
    parseMessageCounters,
    compareVersions,
    normalizeText,
    truncateText,
    parseMessageIndexHTML,
    parseGeneralMessageHistoryHTML,
    generalMessageIndex,
    selectGeneralHistoryRecords,
    enrichGeneralMessageHistories,
    parseSidebarPreviews,
    enrichMessageRecords,
    buildMessageRecordMap,
    messageRecordSignature,
    recordsToMap,
    countUnreadMessageThreads,
    isIncomingMessageRecord,
    countIncomingUnreadThreads,
    hasUnresolvedGeneralDirection,
    resolveMessageCounterTotal,
    messageEventId,
    pruneSeenMessageEvents,
    rememberMessageRecords,
    carryForwardMessageDetails,
    diffMessageThreads,
    mergePendingEvents,
    prunePendingMessageEvents,
    parseTopMenuMessageCount,
    stripCustomerNumber,
    parseInterestOverviewHTML,
    parseInterestDetailHTML,
    entriesToMap,
    diffInterestPairs,
    prunePendingInterestEvents,
    formatMessageNotification,
    formatInterestNotification,
    notificationDeliveryId,
    takeNotificationDeliveryLock,
    mapLimit,
    withLocalStorageMutex,
    withCrossTabProcessLock,
    tryBecomeLeader,
    takeChannelLock,
    parseSmsStatusFromHTML,
    parseCallRegistrationTarget,
    injectQuickNoAnswerStyles,
    submitQuickCallRegistration,
    positionQuickCallRegistrationMenu,
    decorateQuickNoAnswerLinks,
    pinPanelBottomRight,
    setPanelCollapsed,
    initPanelCollapseControls,
    parseLabelCount,
    formatDanishDate,
    getWorkerHoverDateRange,
    parseDanishDate,
    normalizePhoneNumber,
    hasIncomingQueueSuffix,
    pruneRecentOutgoingCalls,
    rememberOutgoingCall,
    consumeRecentOutgoingCall,
    initOutgoingCallTracking,
    formatPhoneNumber,
    getIncomingCallNumberFromHash,
    parseIncomingCallSearchHTML,
    selectPendingIncomingCallRows,
    shouldShowIncomingCallOsNotification,
    validateIPnordicSetupConfig,
    getIPnordicSetupConfig,
    getIPnordicVerification,
    markIPnordicVerified,
    initIPnordicSetupGuide,
    openIPnordicSetupGuide,
    positionDomToast,
    showDomToast,
    showIncomingCallCard,
    parseWorkerProfileHTML,
    parseWorkerStatsHTML,
    parseWorkerCancellationHTML,
    parseWorkerBlockingsHTML,
    buildWorkerProfileURL,
    initWorkerProfileHover,
    initWorkerProfileDeepLinks,
    parseCprBirthDate,
    getAuthorizationProfession,
    buildAuthorizationLookupURL,
    getAuthorizationLookupMatches,
    isMeaningfulAuthorizationDate,
    formatAuthorizationDate,
    getAuthorizationSpecialities,
    getAuthorizationType,
    initAuthorizationLookup,
    isCprLookupAction,
    revealCprLookupActions,
    initCprLookupActions,
    fetchMessageSnapshot,
    refreshMessageEnrichmentIfNeeded,
    processMessageSnapshot,
    processInterestSnapshot,
    constants: Object.freeze({
      ST_MSG_KEY,
      ST_INT_KEY,
      LEADER_KEY,
      SUPPRESS_MS,
      MESSAGE_POLL_MS,
      INTEREST_POLL_MS,
      NOTIFICATION_DELIVERY_TTL_MS,
      NOTIFICATION_DELIVERY_KEY,
      INCOMING_CALL_POLL_MS,
      OUTGOING_CALL_SUPPRESS_MS,
      HEARTBEAT_MS,
      LEASE_MS,
      WORKER_HOVER_CACHE_MS,
      QUICK_NO_ANSWER_TEXT,
      QUICK_CALL_REGISTRATION_OPTIONS,
      PANEL_COLLAPSED_KEY,
      MSG_GENERAL_LIST_URL: MSG_LIST_URLS.generel
    })
  });
  if (IS_TEST) {
    globalThis.__TP_TEST_API__ = TEST_API;
    return;
  }

  if (document.body) startRuntime();
  else window.addEventListener('DOMContentLoaded', startRuntime, { once: true });
})();
