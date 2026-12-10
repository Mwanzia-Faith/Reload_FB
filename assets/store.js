/* ------------------------------------------------------------------
   Front Belt — data layer
   One API, two backends:

   demo      localStorage. Works the moment the page loads, per browser.
             Every console is usable, so the workflow can be tried
             before a database exists.
   firebase  Firestore + Firebase Auth, used automatically as soon as
             assets/firebase-config.js holds a real project config.
             Changes reached by onSnapshot, so a trust upgrade shows on
             the public page without a reload.

   Reads are synchronous-callback based (onClinics) because Firestore
   pushes updates; everything that writes returns a Promise.
-------------------------------------------------------------------*/
(function () {
  'use strict';

  var CFG = window.FIREBASE_CONFIG || {};
  var MODE = (CFG.apiKey && CFG.projectId && CFG.appId) ? 'firebase' : 'demo';
  var SDK = 'https://www.gstatic.com/firebasejs/10.12.5/';
  var DEMO_KEY = 'frontbelt.v3';

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function iso(msAgo) { return new Date(Date.now() - (msAgo || 0)).toISOString(); }
  function rid(p) { return p + Math.random().toString(36).slice(2, 10); }

  /* ================================================================
     DEMO BACKEND
     ================================================================ */
  var state = null;
  var authCbs = [];
  var clinicCbs = [];
  var reqCbs = [];
  var queueCbs = [];
  var orderCbs = [];
  var slotCbs = [];
  var bookingCbs = [];
  /* the live database can drop for a moment — a phone changing network, a
     tab waking up, a busy minute at Google. One failure used to leave the
     site on sample listings until someone reloaded it by hand. These count
     the attempts so it can try again on its own, backing off as it goes. */
  var fbTry = 0, fbRetry = null;

  function seedState() {
    var clinics = (window.FB_DATA.clinics || []).map(function (c) {
      var o = clone(c);
      var mins = o.minutesAgo || 60;
      delete o.minutesAgo;
      o.lastStatusAt = iso(mins * 60000);
      o.updatedAt = o.lastStatusAt;
      o.createdAt = iso(60 * 24 * 30);
      o.published = true;
      o.reviewState = 'approved';
      o.submittedAt = o.createdAt;
      o.reviewedAt = o.createdAt;
      o.ownerUid = null;
      o.registrationNo = '';
      o.licenceRef = '';
      o.note = '';
      o.verifiedAt = o.createdAt;
      return o;
    });
    return { users: [], session: null, clinics: clinics, requests: [], updates: [] };
  }

  function loadState() {
    if (state) return state;
    try {
      var raw = localStorage.getItem(DEMO_KEY);
      if (raw) { state = JSON.parse(raw); }
    } catch (e) { /* private mode, or corrupt */ }
    if (!state || !Array.isArray(state.clinics)) {
      state = seedState();
      try { localStorage.setItem(DEMO_KEY, JSON.stringify(state)); } catch (e) { /* private mode */ }
    }
    if (!state.users) state.users = [];
    if (!state.requests) state.requests = [];
    if (!state.updates) state.updates = [];
    if (!state.queues) state.queues = {};
    if (!state.orders) state.orders = [];
    if (!state.slots) state.slots = {};
    if (!state.bookings) state.bookings = [];
    return state;
  }

  /* demo-mode queue: the same shape the live database uses, so the pages
     do not care which backend is answering */
  function demoQueues() {
    var s = loadState(), out = [];
    Object.keys(s.queues || {}).forEach(function (id) {
      var q = clone(s.queues[id]);
      q.id = id;
      out.push(q);
    });
    return out;
  }
  function demoQueue(listing) {
    var s = loadState();
    if (!s.queues[listing.id]) {
      s.queues[listing.id] = {
        next: 1, done: 0, readyUpTo: 0, minutes: 10, accepting: true,
        ownerUid: listing.ownerUid || '', listingName: listing.name || '',
        updatedAt: new Date().toISOString()
      };
    }
    return s.queues[listing.id];
  }
  function demoOrders(uid) {
    return (loadState().orders || []).filter(function (o) {
      return uid && o.ownerUid === uid;
    }).sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  }

  /* demo-mode appointment board: one record per listing, day and time, in
     exactly the shape the live database uses (slots/{listing_day_time}) */
  function demoSlots() {
    var s = loadState(), out = [];
    Object.keys(s.slots || {}).forEach(function (id) {
      var sl = clone(s.slots[id]);
      sl.id = id;
      out.push(sl);
    });
    return out;
  }
  function demoBookings(uid) {
    return (loadState().bookings || []).filter(function (b) {
      return uid && b.ownerUid === uid;
    }).sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  }

  /* a slot id is its listing, day and time, so two people saving the same
     day cannot end up with two boards */
  function slotId(listingId, day, time) {
    return listingId + '_' + String(day).replace(/-/g, '') + '_' + String(time).replace(/:/g, '');
  }
  function hmToMin(v) {
    var p = String(v || '').split(':');
    var h = Number(p[0]), m = Number(p[1]);
    if (!isFinite(h) || !isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
  }
  function minToHM(min) {
    var h = Math.floor(min / 60), m = min % 60;
    return ('0' + h).slice(-2) + ':' + ('0' + m).slice(-2);
  }

  function persist() {
    try { localStorage.setItem(DEMO_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
    emit();
  }

  /* let other tabs / the same tab know something changed */
  function emit() {
    var rows = loadState().clinics.slice();
    clinicCbs.forEach(function (cb) { try { cb(rows, null); } catch (e) { console.error(e); } });
    var reqs = loadState().requests.slice();
    reqCbs.forEach(function (cb) { try { cb(reqs, null); } catch (e) { console.error(e); } });
    var qs = demoQueues();
    queueCbs.forEach(function (cb) { try { cb(qs, null); } catch (e) { console.error(e); } });
    var me = currentUser();
    var os = demoOrders(me ? me.uid : null);
    orderCbs.forEach(function (cb) { try { cb(os, null); } catch (e) { console.error(e); } });
    var ss = demoSlots();
    slotCbs.forEach(function (cb) { try { cb(ss, null); } catch (e) { console.error(e); } });
    var bs = demoBookings(me ? me.uid : null);
    bookingCbs.forEach(function (cb) { try { cb(bs, null); } catch (e) { console.error(e); } });
    authCbs.forEach(function (cb) { try { cb(currentUser()); } catch (e) { console.error(e); } });
  }

  if (MODE === 'demo') {
    window.addEventListener('storage', function (e) {
      if (e.key !== DEMO_KEY) return;
      state = null; loadState(); emit();
    });
  }

  function currentUser() {
    if (MODE !== 'demo') return fbUser;
    var s = loadState();
    if (!s.session) return null;
    var u = s.users.filter(function (x) { return x.uid === s.session; })[0];
    if (!u) return null;
    return { uid: u.uid, email: u.email, name: u.name, role: u.role, saved: u.saved || [], staff: u.staff || [] };
  }

  /* password digest — SHA-256 when the browser allows it, else a local hash.
     Demo only: real accounts are handled by Firebase Auth. */
  function fnv(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return 'f' + (h >>> 0).toString(16);
  }
  function digest(s) {
    if (window.crypto && crypto.subtle && window.TextEncoder) {
      try {
        return crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(function (buf) {
          return Array.prototype.map.call(new Uint8Array(buf), function (b) {
            return ('0' + b.toString(16)).slice(-2);
          }).join('');
        }).catch(function () { return fnv(s); });
      } catch (e) { /* fall through */ }
    }
    return Promise.resolve(fnv(s));
  }

  function demoSignUp(o) {
    var s = loadState();
    var email = String(o.email || '').trim().toLowerCase();
    if (s.users.some(function (u) { return u.email === email; })) {
      return Promise.reject(new Error('An account with this email already exists. Switch to sign in.'));
    }
    return digest(o.password).then(function (hash) {
      var u = {
        uid: rid('u_'), email: email, name: String(o.name || '').trim() || email.split('@')[0],
        role: o.role === 'provider' ? 'provider' : 'patient',
        passHash: hash, saved: [], createdAt: new Date().toISOString()
      };
      s.users.push(u); s.session = u.uid; persist();
      return publicUser(u);
    });
  }

  function publicUser(u) {
    return { uid: u.uid, email: u.email, name: u.name, role: u.role, saved: u.saved || [], staff: u.staff || [] };
  }

  function demoSignIn(o) {
    var s = loadState();
    var email = String(o.email || '').trim().toLowerCase();
    var u = s.users.filter(function (x) { return x.email === email; })[0];
    if (!u) return Promise.reject(new Error('No account found for that email on this browser. Create an account instead.'));
    return digest(o.password).then(function (hash) {
      if (hash !== u.passHash) throw new Error('That password does not match this account.');
      s.session = u.uid; persist();
      return publicUser(u);
    });
  }

  /* ================================================================
     FIREBASE BACKEND
     ================================================================ */
  var sdkP = null, fbUser = null, fbUnsubs = [], fbPendingRole = 'patient', clinicBuckets = {};

  function loadSdk() {
    if (sdkP) return sdkP;
    sdkP = Promise.all([
      import(SDK + 'firebase-app.js'),
      import(SDK + 'firebase-auth.js'),
      import(SDK + 'firebase-firestore.js')
    ]).then(function (m) {
      var appLib = m[0], authLib = m[1], dbLib = m[2];
      var app = appLib.getApps().length ? appLib.getApp() : appLib.initializeApp(CFG);
      return { appLib: appLib, authLib: authLib, dbLib: dbLib, auth: authLib.getAuth(app), db: dbLib.getFirestore(app) };
    });
    return sdkP;
  }

  function friendly(err) {
    var code = (err && err.code) || '';
    var map = {
      'auth/invalid-credential': 'Email or password is not correct.',
      'auth/invalid-login-credentials': 'Email or password is not correct.',
      'auth/wrong-password': 'That password does not match this account.',
      'auth/user-not-found': 'No account found for that email.',
      'auth/email-already-in-use': 'An account with this email already exists. Switch to sign in.',
      'auth/weak-password': 'Use at least 6 characters for the password.',
      'auth/invalid-email': 'That email address does not look right.',
      'auth/too-many-requests': 'Too many attempts. Wait a minute and try again.',
      'auth/network-request-failed': 'The network dropped. Check your connection and try again.',
      'permission-denied': 'This account is not allowed to do that.',
      'missing-or-insufficient-permissions': 'This account is not allowed to do that.',
      'unavailable': 'The database is unreachable right now. Try again in a moment.'
    };
    return new Error(map[code] || map[(err && err.message || '').toLowerCase()] || (err && err.message) || 'Something went wrong.');
  }

  function notifyClinics(rows, err) {
    clinicCbs.forEach(function (cb) { try { cb(rows, err); } catch (e) { console.error(e); } });
    if (err) scheduleReconnect();
  }

  /* Three queries, merged by id:
       live    published listings — everyone
       mine    the signed-in person's own listings, whatever their state
       hidden  unpublished listings — team only
     Firestore only allows a query its rules can prove, so each listener
     carries the filter its rule depends on. */
  /* Try the database again after a failure. 2.5s, then 5, 10, 20, 30 — up to
     twenty attempts, so a passing drop heals itself without a reload while a
     real outage does not hammer Google from every open tab forever. */
  function scheduleReconnect() {
    if (MODE !== 'firebase' || fbRetry) return;
    if (fbTry >= 20) return;
    fbTry++;
    var wait = Math.min(30000, 2500 * Math.pow(2, fbTry - 1));
    fbRetry = setTimeout(function () {
      fbRetry = null;
      connectClinics();
    }, wait);
  }

  function connectClinics() {
    if (MODE !== 'firebase') return;
    fbUnsubs.forEach(function (f) { try { f(); } catch (e) {} });
    fbUnsubs = [];
    clinicBuckets = {};
    loadSdk().then(function (S) {
      var col = S.dbLib.collection(S.db, 'clinics');

      function listen(key, q) {
        fbUnsubs.push(S.dbLib.onSnapshot(q, function (snap) {
          clinicBuckets[key] = snap.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; });
          var seen = {}, rows = [];
          Object.keys(clinicBuckets).forEach(function (k) {
            clinicBuckets[k].forEach(function (r) {
              if (r && r.id && !seen[r.id]) { seen[r.id] = 1; rows.push(r); }
            });
          });
          rows.sort(function (a, b) { return String(a.name || '').localeCompare(String(b.name || '')); });
          fbTry = 0;
          notifyClinics(rows, null);
        }, function (err) {
          notifyClinics(null, friendly(err));
        }));
      }

      listen('live', S.dbLib.query(col, S.dbLib.where('published', '==', true)));
      if (fbUser) {
        listen('mine', S.dbLib.query(col, S.dbLib.where('ownerUid', '==', fbUser.uid)));
        if (fbUser.role === 'admin') {
          listen('hidden', S.dbLib.query(col, S.dbLib.where('published', '==', false)));
        }
      }
    }).catch(function (err) { notifyClinics(null, friendly(err)); });
  }

  function ensureProfile(U) {
    loadSdk().then(function (S) {
      var ref = S.dbLib.doc(S.db, 'users', U.uid);
      return S.dbLib.getDoc(ref).then(function (snap) {
        if (snap.exists()) return snap.data();
        var base = {
          name: (U.displayName || (U.email || '').split('@')[0]),
          email: U.email || '',
          role: fbPendingRole === 'provider' ? 'provider' : 'patient',
          saved: [],
          staff: [],
          createdAt: new Date().toISOString()
        };
        return S.dbLib.setDoc(ref, base).then(function () { return base; });
      });
    }).then(function (profile) {
      fbUser = {
        uid: U.uid, email: U.email || '', name: profile.name || '',
                    role: profile.role || 'patient', saved: profile.saved || [], staff: profile.staff || []
      };
      authCbs.forEach(function (cb) { try { cb(fbUser); } catch (e) {} });
      connectClinics();
    }).catch(function (err) {
      console.error('Profile load failed', err);
      fbUser = { uid: U.uid, email: U.email || '', name: '', role: 'patient', saved: [], staff: [] };
      authCbs.forEach(function (cb) { try { cb(fbUser); } catch (e) {} });
      connectClinics();
    });
  }

  if (MODE === 'firebase') {
    loadSdk().then(function (S) {
      S.authLib.onAuthStateChanged(S.auth, function (U) {
        if (U) { ensureProfile(U); }
        else {
          fbUser = null;
          authCbs.forEach(function (cb) { try { cb(null); } catch (e) {} });
          connectClinics();
        }
      });
    }).catch(function (err) {
      console.error('Firebase failed to start:', err);
      notifyClinics(null, new Error('Could not reach the database. Showing sample data.'));
      scheduleReconnect();
    });
  }

  /* ================================================================
     PUBLIC API
     ================================================================ */
  var FB = {
    mode: MODE,

    /* ---- auth ---- */
    user: currentUser,

    onAuth: function (cb) {
      authCbs.push(cb);
      cb(currentUser());
      return function () { authCbs = authCbs.filter(function (f) { return f !== cb; }); };
    },

    signUp: function (o) {
      if (MODE === 'demo') return demoSignUp(o);
      fbPendingRole = o.role === 'provider' ? 'provider' : 'patient';
      return loadSdk().then(function (S) {
        return S.authLib.createUserWithEmailAndPassword(S.auth, o.email, o.password)
          .then(function (cred) {
            if (o.name) return S.authLib.updateProfile(cred.user, { displayName: o.name }).then(function () { return cred.user; });
            return cred.user;
          });
      }).then(function (U) {
        return ensureProfilePromise(U);
      }).catch(function (err) { throw friendly(err); });
    },

    signIn: function (o) {
      if (MODE === 'demo') return demoSignIn(o);
      return loadSdk().then(function (S) {
        return S.authLib.signInWithEmailAndPassword(S.auth, o.email, o.password);
      }).then(function (cred) {
        return ensureProfilePromise(cred.user);
      }).catch(function (err) { throw friendly(err); });
    },

    signOut: function () {
      if (MODE === 'demo') {
        var s = loadState(); s.session = null; persist();
        return Promise.resolve();
      }
      return loadSdk().then(function (S) { return S.authLib.signOut(S.auth); });
    },

    /* demo-only helper so the team console can be previewed */
    demoAdmin: function () {
      var s = loadState();
      var u = s.users.filter(function (x) { return x.email === 'team@frontbelt.demo'; })[0];
      if (!u) {
        u = { uid: 'u_team', email: 'team@frontbelt.demo', name: 'Front Belt team', role: 'admin', passHash: fnv('demo'), saved: [], createdAt: new Date().toISOString() };
        s.users.push(u);
      }
      s.session = u.uid; persist();
      return Promise.resolve(publicUser(u));
    },

    /* ---- clinics ---- */
    onClinics: function (cb) {
      clinicCbs.push(cb);
      if (MODE === 'demo') {
        cb(loadState().clinics.slice(), null);
      } else {
        loadSdk().then(function () { cb(null, null); });
        if (clinicCbs.length === 1) connectClinics();
      }
      return function () { clinicCbs = clinicCbs.filter(function (f) { return f !== cb; }); };
    },

    saveClinic: function (data) {
      var payload = {
        name: String(data.name || '').trim(),
        category: String(data.category || 'health').trim() || 'health',
        type: String(data.type || '').trim(),
        area: String(data.area || '').trim(),
        address: String(data.address || '').trim(),
        lat: Number(data.lat),
        lng: Number(data.lng),
        phone: String(data.phone || '').trim(),
        hours: String(data.hours || '').trim(),
        services: Array.isArray(data.services) ? data.services : [],
        pricing: String(data.pricing || '').trim(),
        note: String(data.note || '').trim(),
        registrationNo: String(data.registrationNo || '').trim(),
        licenceRef: String(data.licenceRef || '').trim()
      };
      /* the website link is a Premier add-on. Only touched when the caller sent
         it, so a Basic edit cannot erase a saved address. */
      if (data.website !== undefined) {
        var web = String(data.website || '').trim();
        if (web && !/^https?:\/\//i.test(web)) web = 'https://' + web;
        if (web && !/^https?:\/\/[^\s/$.?#][^\s]*\.[^\s]+$/i.test(web)) {
          return Promise.reject(new Error('That website address does not look right. Use something like https://yourbusiness.co.ke.'));
        }
        payload.website = web;
      }
      /* the days the business opens. Every missed-update count is measured in
         these days, so a day it is closed never counts against it. Left alone
         when the caller did not send the list (a status-only save). */
      if (data.openDays !== undefined) {
        var days = [];
        (Array.isArray(data.openDays) ? data.openDays : []).forEach(function (n) {
          n = Number(n);
          if (isFinite(n) && n >= 0 && n <= 6 && n === Math.floor(n) && days.indexOf(n) < 0) days.push(n);
        });
        if (!days.length) {
          return Promise.reject(new Error('Tick at least one working day — the days you open.'));
        }
        payload.openDays = days.sort(function (a, b) { return a - b; });
      }
      /* a partner submitting or resubmitting puts the listing back in the queue */
      if (data.reviewState) payload.reviewState = String(data.reviewState);
      if (!payload.name) return Promise.reject(new Error('Give the listing a name.'));
      if (!payload.area) return Promise.reject(new Error('Choose the area.'));
      /* The pin is what customers are routed to, so it has to be a real point
         in Kenya. This is what stops an empty field saving as 0,0, a swapped
         pair like 36.8 / -1.29, and a missing minus sign. */
      if (!isFinite(payload.lat) || !isFinite(payload.lng)) {
        return Promise.reject(new Error('Put the pin on the map, or tap “Use my current location”, so the listing has a location.'));
      }
      if (Math.abs(payload.lat) < 0.0005 && Math.abs(payload.lng) < 0.0005) {
        return Promise.reject(new Error('That pin is at 0,0 — out in the ocean. Tap the map at your entrance, then save again.'));
      }
      if (payload.lat < -4.9 || payload.lat > 5.2 || payload.lng < 33.8 || payload.lng > 42.2) {
        return Promise.reject(new Error('That point is outside Kenya. Check the two numbers are not swapped: in Nairobi, latitude is about -1.29 and longitude about 36.82.'));
      }

      /* stamped by the console when the pin itself changes, so a move is
         visible afterwards instead of silently rewriting the location */
      if (data.locationMovedAt) payload.locationMovedAt = String(data.locationMovedAt);

      payload.updatedAt = new Date().toISOString();

      if (MODE === 'demo') {
        var s = loadState();
        if (data.id) {
          var i = s.clinics.findIndex(function (c) { return c.id === data.id; });
          if (i < 0) return Promise.reject(new Error('That clinic no longer exists.'));
          Object.assign(s.clinics[i], payload);
          s.clinics[i].sample = false;
          persist();
          return Promise.resolve(data.id);
        }
        if (data.trust) payload.trust = data.trust;
        else payload.trust = 'Listed';
        /* a listing entered by a partner starts in the queue; a listing
           entered by the team is already reviewed */
        payload.reviewState = data.reviewState || (data.ownerUid ? 'pending' : 'approved');
        payload.published = payload.reviewState === 'approved' ? !!data.published : false;
        payload.submittedAt = new Date().toISOString();
        payload.ownerUid = data.ownerUid || null;
        payload.status = data.status || 'unknown';
        payload.waitMinutes = data.waitMinutes == null ? null : data.waitMinutes;
        payload.busy = data.busy || 0;
        payload.lastStatusAt = data.lastStatusAt || null;
        payload.createdAt = new Date().toISOString();
        payload.sample = false;
        payload.id = rid('c_');
        s.clinics.push(payload);
        persist();
        return Promise.resolve(payload.id);
      }

      return loadSdk().then(function (S) {
        if (data.id) {
          var ref = S.dbLib.doc(S.db, 'clinics', data.id);
          return S.dbLib.updateDoc(ref, payload).then(function () { return data.id; });
        }
        var base = Object.assign(payload, {
          trust: data.trust || 'Listed',
          reviewState: data.reviewState || (data.ownerUid ? 'pending' : 'approved'),
          submittedAt: new Date().toISOString(),
          published: false,
          ownerUid: data.ownerUid || null,
          status: data.status || 'unknown',
          waitMinutes: data.waitMinutes == null ? null : data.waitMinutes,
          busy: data.busy || 0,
          lastStatusAt: data.lastStatusAt || null,
          createdAt: new Date().toISOString()
        });
        return S.dbLib.addDoc(S.dbLib.collection(S.db, 'clinics'), base).then(function (r) { return r.id; });
      }).catch(function (err) { throw friendly(err); });
    },

    setTrust: function (id, level) {
      return setField(id, { trust: level, trustUpdatedAt: new Date().toISOString() });
    },

    setPublished: function (id, val) {
      return setField(id, { published: !!val });
    },

    /* where the daily email nudge should go. A partner may set this itself —
       it is its own address, and refusing it would mean we cannot remind them. */
    setReminders: function (id, opts) {
      opts = opts || {};
      var email = String(opts.email || '').trim();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return Promise.reject(new Error('That email address does not look right. Use something like owner@yourbusiness.co.ke.'));
      }
      if (opts.on && !email) {
        return Promise.reject(new Error('Type the email address the reminder should go to.'));
      }
      /* the times the partner actually opens and closes, so the reminders
         arrive then instead of at a time we guessed */
      var hm = function (t) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || '')); };
      var open = hm(opts.open) ? String(opts.open) : '08:00';
      var close = hm(opts.close) ? String(opts.close) : '18:00';
      if (close <= open) {
        return Promise.reject(new Error('Your closing time must be after your opening time.'));
      }
      return setField(id, { remindEmail: email, remindOn: !!opts.on, remindOpen: open, remindClose: close });
    },

    /* the partner's plan: Trial, Basic or Premier. A team action — a partner
       can never set this on their own record (see firestore.rules). */
    setPlan: function (id, plan) {
      return setField(id, { plan: String(plan || 'Trial'), planUpdatedAt: new Date().toISOString() });
    },

    /* the review queue — team actions.
       in_review: a reviewer has picked it up
       approved:  goes live immediately
       denied:    stays hidden and carries the reason the partner sees */
    reviewListing: function (id, decision, opts) {
      opts = opts || {};
      var now = new Date().toISOString();
      var patch = {
        reviewState: decision,
        reviewedAt: now,
        updatedAt: now,
        reviewerUid: (currentUser() || {}).uid || ''
      };
      if (decision === 'in_review') {
        patch.reviewStartedAt = now;
      } else if (decision === 'approved') {
        patch.published = true;
        patch.reviewedAt = now;
        patch.deniedReason = '';
        patch.deniedChecks = [];
        patch.verifiedAt = now;
      } else if (decision === 'denied') {
        patch.published = false;
        patch.deniedReason = String(opts.reason || '').trim();
        patch.deniedChecks = Array.isArray(opts.checks) ? opts.checks : [];
      }
      return setField(id, patch);
    },

    /* the partner's side of a rejection: fix what was wrong, send it back */
    resubmitListing: function (id, note) {
      var now = new Date().toISOString();
      return setField(id, {
        reviewState: 'pending',
        submittedAt: now,
        reviewedAt: null,
        reviewStartedAt: null,
        deniedReason: '',
        deniedChecks: [],
        partnerNote: String(note || ''),
        published: false
      });
    },

    deleteClinic: function (id) {
      if (MODE === 'demo') {
        var s = loadState();
        s.clinics = s.clinics.filter(function (c) { return c.id !== id; });
        s.requests = s.requests.filter(function (r) { return r.clinicId !== id; });
        persist();
        return Promise.resolve();
      }
      return loadSdk().then(function (S) {
        return S.dbLib.deleteDoc(S.dbLib.doc(S.db, 'clinics', id));
      }).catch(function (err) { throw friendly(err); });
    },

    logStatus: function (id, patch) {
      var entry = {
        status: patch.status,
        waitMinutes: patch.waitMinutes == null ? null : Number(patch.waitMinutes),
        busy: Number(patch.busy || 0),
        note: String(patch.note || ''),
        /* whose name the business chose in the console: the owner or one of
           the people they put in charge. It is a record of the update, not an
           identity check — the account is what proves the update was allowed. */
        by: String(patch.by || (currentUser() || {}).name || ''),
        createdAt: new Date().toISOString()
      };
      var s;
      if (MODE === 'demo') {
        s = loadState();
        var c = s.clinics.filter(function (x) { return x.id === id; })[0];
        if (!c) return Promise.reject(new Error('That clinic no longer exists.'));
        Object.assign(c, entry, { lastStatusAt: entry.createdAt, updatedAt: entry.createdAt });
        entry.id = rid('h_'); entry.clinicId = id;
        if (!entry.by) entry.by = (currentUser() || {}).name || 'clinic';
        s.updates.unshift(entry);
        persist();
        return Promise.resolve();
      }
      return loadSdk().then(function (S) {
        var ref = S.dbLib.doc(S.db, 'clinics', id);
        return S.dbLib.updateDoc(ref, {
          status: entry.status, waitMinutes: entry.waitMinutes, busy: entry.busy,
          note: entry.note, lastStatusAt: entry.createdAt, updatedAt: entry.createdAt
        }).then(function () {
          return S.dbLib.addDoc(S.dbLib.collection(S.db, 'clinics', id, 'updates'), entry);
        });
      }).catch(function (err) { throw friendly(err); });
    },

    history: function (id) {
      if (MODE === 'demo') {
        var rows = loadState().updates.filter(function (u) { return u.clinicId === id; }).slice(0, 15);
        return Promise.resolve(rows);
      }
      return loadSdk().then(function (S) {
        return S.dbLib.getDocs(S.dbLib.query(
          S.dbLib.collection(S.db, 'clinics', id, 'updates'),
          S.dbLib.orderBy('createdAt', 'desc'),
          S.dbLib.limit(15)
        ));
      }).then(function (snap) {
        return snap.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; });
      }).catch(function () { return []; });
    },

    /* ---- verification requests ---- */
    onRequests: function (cb) {
      if (MODE === 'demo') {
        reqCbs.push(cb); cb(loadState().requests.slice(), null);
        return function () { reqCbs = reqCbs.filter(function (f) { return f !== cb; }); };
      }
      var stop = null;
      loadSdk().then(function (S) {
        stop = S.dbLib.onSnapshot(S.dbLib.query(S.dbLib.collection(S.db, 'requests'), S.dbLib.orderBy('createdAt', 'desc')), function (snap) {
          cb(snap.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }), null);
        }, function (err) { cb([], friendly(err)); });
      });
      return function () { if (stop) stop(); };
    },

    createRequest: function (r) {
      var entry = {
        clinicId: r.clinicId || '',
        clinicName: r.clinicName || '',
        ownerUid: r.ownerUid || (currentUser() || {}).uid || '',
        email: (currentUser() || {}).email || r.email || '',
        levelRequested: r.levelRequested || 'Verified',
        registrationNo: r.registrationNo || '',
        licenceRef: r.licenceRef || '',
        message: r.message || '',
        state: 'pending',
        createdAt: new Date().toISOString()
      };
      if (MODE === 'demo') {
        var s = loadState();
        entry.id = rid('r_');
        s.requests.unshift(entry);
        persist();
        return Promise.resolve(entry.id);
      }
      return loadSdk().then(function (S) {
        return S.dbLib.addDoc(S.dbLib.collection(S.db, 'requests'), entry).then(function (x) { return x.id; });
      }).catch(function (err) { throw friendly(err); });
    },

    resolveRequest: function (id, state_, note) {
      if (MODE === 'demo') {
        var s = loadState();
        var r = s.requests.filter(function (x) { return x.id === id; })[0];
        if (!r) return Promise.resolve();
        r.state = state_; r.reviewNote = note || ''; r.reviewedAt = new Date().toISOString();
        persist();
        return Promise.resolve();
      }
      return loadSdk().then(function (S) {
        return S.dbLib.updateDoc(S.dbLib.doc(S.db, 'requests', id), {
          state: state_, reviewNote: note || '', reviewedAt: new Date().toISOString()
        });
      }).catch(function (err) { throw friendly(err); });
    },

    /* ---- the food queue ------------------------------------------------
       A bakery, pizza place or restaurant hands out ticket numbers. The
       counters live in queues/{listingId} and hold no personal data, so
       anyone may read them — that is how a customer sees how many orders
       are ahead. The orders themselves carry a name and what was asked
       for, so only the business that owns the listing (and the Front Belt
       team) can read them. */
    onQueues: function (cb) {
      if (MODE === 'demo') {
        var send = function (rows, err) { cb(rows, err); };
        queueCbs.push(send);
        cb(demoQueues(), null);
        return function () { queueCbs = queueCbs.filter(function (f) { return f !== send; }); };
      }
      var stopQ = null;
      loadSdk().then(function (S) {
        stopQ = S.dbLib.onSnapshot(S.dbLib.collection(S.db, 'queues'), function (snap) {
          cb(snap.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }), null);
        }, function (err) { cb([], friendly(err)); });
      }).catch(function (err) { cb([], friendly(err)); });
      return function () { if (stopQ) stopQ(); };
    },

    /* join the queue: one transaction takes the next ticket number, writes
       the order, and moves the counter on, so two taps at once cannot end up
       with the same number */
    placeOrder: function (listing, order) {
      var name = String((order && order.name) || '').trim();
      var item = String((order && order.item) || '').trim();
      if (!name) return Promise.reject(new Error('Put a name the counter can call when your order is ready.'));
      if (!item) return Promise.reject(new Error('Say what you are ordering, so the kitchen knows what to make.'));
      if (name.length > 60 || item.length > 200) return Promise.reject(new Error('Keep the name and the order short — under 60 and 200 characters.'));
      var entry = {
        listingId: listing.id,
        listingName: listing.name || '',
        ownerUid: listing.ownerUid || '',
        customerUid: (currentUser() || {}).uid || null,
        name: name,
        item: item,
        status: 'waiting',
        createdAt: new Date().toISOString()
      };
      if (MODE === 'demo') {
        var s = loadState();
        var dq = demoQueue(listing);
        if (dq.accepting === false) return Promise.reject(new Error('This place has paused orders for now. Call them instead.'));
        entry.no = Number(dq.next) || 1;
        entry.id = rid('o_');
        dq.next = entry.no + 1;
        dq.updatedAt = new Date().toISOString();
        s.orders.unshift(entry);
        persist();
        return Promise.resolve({ id: entry.id, no: entry.no, minutes: Number(dq.minutes) || 10 });
      }
      return loadSdk().then(function (S) {
        var qRef = S.dbLib.doc(S.db, 'queues', listing.id);
        return S.dbLib.runTransaction(S.db, function (tx) {
          return tx.get(qRef).then(function (snap) {
            var q = snap.exists() ? snap.data() : null;
            if (q && q.accepting === false) throw new Error('This place has paused orders for now. Call them instead.');
            var no = q ? (Number(q.next) || 1) : 1;
            var minutes = q && Number(q.minutes) ? Number(q.minutes) : 10;
            var orderRef = S.dbLib.doc(S.dbLib.collection(S.db, 'orders'));
            entry.no = no;
            tx.set(orderRef, entry);
            if (q) tx.update(qRef, { next: no + 1, updatedAt: new Date().toISOString() });
            else tx.set(qRef, {
              next: no + 1, done: 0, readyUpTo: 0, minutes: minutes, accepting: true,
              ownerUid: entry.ownerUid, listingName: entry.listingName, updatedAt: new Date().toISOString()
            });
            return { id: orderRef.id, no: no, minutes: minutes };
          });
        });
      }).catch(function (err) { throw friendly(err); });
    },

    cancelOrder: function (order, listingId) {
      if (!order || !order.id) return Promise.resolve();
      var lid = listingId || order.listingId || '';
      var now = new Date().toISOString();
      /* A cancelled ticket must not keep pushing everyone else back. If it was
         the next one to be served, the counter steps over it; a cancellation
         further down the line leaves no gap anybody can see. */
      if (MODE === 'demo') {
        var s = loadState();
        var o = (s.orders || []).filter(function (x) { return x.id === order.id; })[0];
        if (o) { o.status = 'cancelled'; o.updatedAt = now; }
        var dq = s.queues[lid];
        if (dq && Number(order.no) === (Number(dq.done) || 0) + 1) dq.done = Number(order.no);
        persist();
        return Promise.resolve();
      }
      return loadSdk().then(function (S) {
        var oRef = S.dbLib.doc(S.db, 'orders', order.id);
        var qRef = S.dbLib.doc(S.db, 'queues', lid);
        return S.dbLib.runTransaction(S.db, function (tx) {
          return tx.get(qRef).then(function (snap) {
            tx.update(oRef, { status: 'cancelled', updatedAt: now });
            if (snap.exists()) {
              var q = snap.data() || {};
              var n = Number(order.no) || 0;
              if (n && n === (Number(q.done) || 0) + 1) tx.update(qRef, { done: n, updatedAt: now });
            }
            return null;
          });
        });
      }).catch(function (err) { throw friendly(err); });
    },

    /* every order this partner owns, newest first. One query on ownerUid only,
       so no composite index is needed; the console filters by listing. */
    onPartnerOrders: function (cb) {
      var u = currentUser();
      if (MODE === 'demo') {
        var send = function (rows, err) { cb(rows, err); };
        orderCbs.push(send);
        cb(demoOrders(u ? u.uid : null), null);
        return function () { orderCbs = orderCbs.filter(function (f) { return f !== send; }); };
      }
      if (!u) { cb([], null); return function () {}; }
      var stopO = null;
      loadSdk().then(function (S) {
        stopO = S.dbLib.onSnapshot(
          S.dbLib.query(S.dbLib.collection(S.db, 'orders'), S.dbLib.where('ownerUid', '==', u.uid)),
          function (snap) {
            cb(snap.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }), null);
          }, function (err) { cb([], friendly(err)); });
      }).catch(function (err) { cb([], friendly(err)); });
      return function () { if (stopO) stopO(); };
    },

    /* the partner's two dials: how long one order takes, and whether the
       queue is open. Kept beside the counter, not on the public listing. */
    saveQueue: function (listing, opts) {
      var minutes = Number(opts && opts.minutes);
      if (!isFinite(minutes) || minutes < 1 || minutes > 240) {
        return Promise.reject(new Error('Set how many minutes one order takes — a number from 1 to 240.'));
      }
      var patch = {
        minutes: Math.round(minutes),
        accepting: !!(opts && opts.accepting),
        ownerUid: listing.ownerUid || '',
        listingName: listing.name || '',
        updatedAt: new Date().toISOString()
      };
      if (MODE === 'demo') {
        var dq = demoQueue(listing);
        Object.assign(dq, patch);
        persist();
        return Promise.resolve();
      }
      return loadSdk().then(function (S) {
        var ref = S.dbLib.doc(S.db, 'queues', listing.id);
        /* a queue that has never had an order still needs its three counters,
           so the first customer's update has something to step over */
        return S.dbLib.getDoc(ref).then(function (snap) {
          if (snap.exists()) return S.dbLib.setDoc(ref, patch, { merge: true });
          return S.dbLib.setDoc(ref, Object.assign({ next: 1, done: 0, readyUpTo: 0 }, patch));
        });
      }).catch(function (err) { throw friendly(err); });
    },

    /* move a ticket on: ready (call it out), done (collected), cancelled.
       The order and the counter move together in one batch, so the number
       a customer sees is never a step ahead of the order behind it. */
    setOrderStatus: function (listing, order, status) {
      if (!order || !order.id) return Promise.resolve();
      var now = new Date().toISOString();
      if (MODE === 'demo') {
        var s = loadState();
        var o = (s.orders || []).filter(function (x) { return x.id === order.id; })[0];
        if (o) { o.status = status; o.updatedAt = now; }
        var dq = demoQueue(listing);
        if (status === 'ready') dq.readyUpTo = Math.max(Number(dq.readyUpTo) || 0, Number(order.no) || 0);
        if (status === 'done') dq.done = Math.max(Number(dq.done) || 0, Number(order.no) || 0);
        dq.updatedAt = now;
        persist();
        return Promise.resolve();
      }
      return loadSdk().then(function (S) {
        var b = S.dbLib.writeBatch(S.db);
        var patch = { status: status, updatedAt: now };
        if (status === 'ready') patch.readyAt = now;
        if (status === 'done') patch.servedAt = now;
        b.update(S.dbLib.doc(S.db, 'orders', order.id), patch);
        var qp = { updatedAt: now };
        if (status === 'ready') qp.readyUpTo = Math.max(0, Number(order.no) || 0);
        if (status === 'done') qp.done = Math.max(0, Number(order.no) || 0);
        b.update(S.dbLib.doc(S.db, 'queues', listing.id), qp);
        return b.commit();
      }).catch(function (err) { throw friendly(err); });
    },

    /* ---- the appointment board (Beauty) -------------------------------
       A salon, kinyozi or spa sells times, not tickets. The day is cut into
       slots the partner sets (how many minutes each, how many people at
       once) and each time lives in slots/{listing_day_time} with only a
       count of bookings — no names — so the public may read it and see
       which times are still free. Bookings sit in `bookings`, readable
       only by the business and the team; the Front Belt team sees both. */
    onSlots: function (cb) {
      if (MODE === 'demo') {
        var send = function (rows, err) { cb(rows, err); };
        slotCbs.push(send);
        cb(demoSlots(), null);
        return function () { slotCbs = slotCbs.filter(function (f) { return f !== send; }); };
      }
      var stopS = null;
      loadSdk().then(function (S) {
        stopS = S.dbLib.onSnapshot(S.dbLib.collection(S.db, 'slots'), function (snap) {
          cb(snap.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }), null);
        }, function (err) { cb([], friendly(err)); });
      }).catch(function (err) { cb([], friendly(err)); });
      return function () { if (stopS) stopS(); };
    },

    /* the partner sets the day: open, close, minutes a slot and people at
       once. Times already booked keep their count; times no longer in the
       window come off the board. */
    saveDaySlots: function (listing, cfg) {
      var day = String((cfg && cfg.day) || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return Promise.reject(new Error('Pick the day these times are for.'));
      var open = hmToMin(cfg && cfg.open), close = hmToMin(cfg && cfg.close);
      var mins = Number(cfg && cfg.minutes), chairs = Number(cfg && cfg.chairs);
      if (open == null || close == null) return Promise.reject(new Error('Set the time you open and the time you close.'));
      if (close <= open) return Promise.reject(new Error('Closing time has to be after opening time.'));
      if (!isFinite(mins) || mins < 5 || mins > 240) return Promise.reject(new Error('Set how long one appointment takes — 5 to 240 minutes.'));
      if (!isFinite(chairs) || chairs < 1 || chairs > 20) return Promise.reject(new Error('Set how many people you can take at the same time — 1 to 20.'));
      var times = [];
      for (var m = open; m + mins <= close; m += mins) times.push(minToHM(m));
      if (!times.length) return Promise.reject(new Error('That window is too short for even one appointment.'));
      var accepting = !!(cfg && cfg.accepting);
      var now = new Date().toISOString();
      var build = function (prev) {
        var p = prev || {};
        return {
          listingId: listing.id,
          listingName: listing.name || '',
          ownerUid: listing.ownerUid || '',
          day: day,
          time: prev ? prev.time : '',
          minutes: Math.round(mins),
          capacity: Math.round(chairs),
          taken: Math.min(Number(p.taken) || 0, Math.round(chairs)),
          accepting: accepting,
          updatedAt: now
        };
      };
      if (MODE === 'demo') {
        var s = loadState();
        Object.keys(s.slots || {}).forEach(function (k) {
          var sl = s.slots[k];
          if (sl.listingId === listing.id && sl.day === day && times.indexOf(sl.time) === -1) delete s.slots[k];
        });
        times.forEach(function (t) {
          var id = slotId(listing.id, day, t);
          var next = build(s.slots[id]);
          next.time = t;
          s.slots[id] = next;
        });
        persist();
        return Promise.resolve(times.length);
      }
      return loadSdk().then(function (S) {
        var col = S.dbLib.collection(S.db, 'slots');
        return S.dbLib.getDocs(S.dbLib.query(col, S.dbLib.where('listingId', '==', listing.id))).then(function (snap) {
          var existing = {};
          snap.docs.forEach(function (d) {
            var sl = d.data() || {};
            if (sl.day === day) existing[sl.time] = { id: d.id, data: sl };
          });
          var b = S.dbLib.writeBatch(S.db);
          Object.keys(existing).forEach(function (t) {
            if (times.indexOf(t) === -1) b.delete(S.dbLib.doc(S.db, 'slots', existing[t].id));
          });
          times.forEach(function (t) {
            var ref = S.dbLib.doc(S.db, 'slots', slotId(listing.id, day, t));
            var next = build(existing[t] ? existing[t].data : null);
            next.time = t;
            b.set(ref, next, { merge: true });
          });
          return b.commit();
        }).then(function () { return times.length; });
      }).catch(function (err) { throw friendly(err); });
    },

    /* the partner records bookings taken at the counter or by phone, so the
       board a customer sees matches the book on the desk */
    slotTaken: function (listing, slot, value) {
      if (!slot || !slot.id) return Promise.reject(new Error('That time is not on the board.'));
      var v = Math.round(Number(value));
      var cap = Number(slot.capacity) || 0;
      if (!isFinite(v) || v < 0 || v > cap) return Promise.reject(new Error('Bookings for a time must be between 0 and ' + cap + '.'));
      var now = new Date().toISOString();
      if (MODE === 'demo') {
        var s = loadState();
        if (!s.slots[slot.id]) return Promise.reject(new Error('That time is no longer on the board.'));
        s.slots[slot.id].taken = v;
        s.slots[slot.id].updatedAt = now;
        persist();
        return Promise.resolve();
      }
      return loadSdk().then(function (S) {
        return S.dbLib.updateDoc(S.dbLib.doc(S.db, 'slots', slot.id), { taken: v, updatedAt: now });
      }).catch(function (err) { throw friendly(err); });
    },

    /* a customer takes one seat at one time: one transaction checks the seat
       is free, writes the booking and counts it, so two people tapping the
       last chair cannot both get it */
    bookSlot: function (listing, slot, info) {
      var name = String((info && info.name) || '').trim();
      var service = String((info && info.serviceName) || '').trim();
      /* the number the business calls if the time has to change */
      var phone = String((info && info.phone) || '').trim();
      if (!slot || !slot.id) return Promise.reject(new Error('Pick a time first.'));
      if (!name) return Promise.reject(new Error('Put the name the counter should call.'));
      if (!service) return Promise.reject(new Error('Say what you are coming in for.'));
      if (phone.replace(/[^0-9]/g, '').length < 9 || phone.length > 24) {
        return Promise.reject(new Error('Put a phone number the business can call, like 0712 345 678.'));
      }
      if (name.length > 60 || service.length > 200) return Promise.reject(new Error('Keep the name and the service under 60 and 200 characters.'));
      var entry = {
        listingId: listing.id,
        listingName: listing.name || '',
        ownerUid: listing.ownerUid || '',
        customerUid: (currentUser() || {}).uid || null,
        name: name,
        serviceName: service,
        phone: phone,
        slotId: slot.id,
        day: slot.day,
        time: slot.time,
        status: 'booked',
        createdAt: new Date().toISOString()
      };
      if (MODE === 'demo') {
        var s = loadState();
        var sl = s.slots[slot.id];
        if (!sl) return Promise.reject(new Error('That time is no longer on the board. Pick another.'));
        if (sl.accepting === false) return Promise.reject(new Error('This business has paused bookings. Call them instead.'));
        if ((Number(sl.taken) || 0) >= (Number(sl.capacity) || 0)) return Promise.reject(new Error('That time just filled up. Pick another.'));
        sl.taken = (Number(sl.taken) || 0) + 1;
        sl.updatedAt = new Date().toISOString();
        entry.id = rid('b_');
        s.bookings.unshift(entry);
        persist();
        return Promise.resolve({ id: entry.id, day: entry.day, time: entry.time });
      }
      return loadSdk().then(function (S) {
        var ref = S.dbLib.doc(S.db, 'slots', slot.id);
        return S.dbLib.runTransaction(S.db, function (tx) {
          return tx.get(ref).then(function (snap) {
            if (!snap.exists()) throw new Error('That time is no longer on the board. Pick another.');
            var sl = snap.data() || {};
            if (sl.accepting === false) throw new Error('This business has paused bookings. Call them instead.');
            if ((Number(sl.taken) || 0) >= (Number(sl.capacity) || 0)) throw new Error('That time just filled up. Pick another.');
            var bookRef = S.dbLib.doc(S.dbLib.collection(S.db, 'bookings'));
            tx.set(bookRef, entry);
            tx.update(ref, { taken: (Number(sl.taken) || 0) + 1, updatedAt: new Date().toISOString() });
            return { id: bookRef.id, day: entry.day, time: entry.time };
          });
        });
      }).catch(function (err) { throw friendly(err); });
    },

    /* the partner cancels a booking from its own console (a call, a no-show),
       which also frees the place on the board */
    cancelBooking: function (booking, slot) {
      if (!booking || !booking.id) return Promise.resolve();
      var now = new Date().toISOString();
      var slotRef = booking.slotId || (slot && slot.id) || '';
      /* demo records are the live objects, so the old status is read first */
      var wasCancelled = booking.status === 'cancelled';
      if (MODE === 'demo') {
        var s = loadState();
        var b = (s.bookings || []).filter(function (x) { return x.id === booking.id; })[0];
        if (b) { b.status = 'cancelled'; b.updatedAt = now; }
        var sl = s.slots[slotRef];
        if (sl && !wasCancelled) sl.taken = Math.max(0, (Number(sl.taken) || 0) - 1);
        persist();
        return Promise.resolve();
      }
      return loadSdk().then(function (S) {
        var bRef = S.dbLib.doc(S.db, 'bookings', booking.id);
        var sRef = S.dbLib.doc(S.db, 'slots', slotRef);
        return S.dbLib.runTransaction(S.db, function (tx) {
          return tx.get(sRef).then(function (snap) {
            tx.update(bRef, { status: 'cancelled', updatedAt: now });
            if (snap.exists() && !wasCancelled) {
              var sl = snap.data() || {};
              tx.update(sRef, { taken: Math.max(0, (Number(sl.taken) || 0) - 1), updatedAt: now });
            }
            return null;
          });
        });
      }).catch(function (err) { throw friendly(err); });
    },

    /* every booking this partner owns; the console filters by day and time */
    onPartnerBookings: function (cb) {
      var u = currentUser();
      if (MODE === 'demo') {
        var send = function (rows, err) { cb(rows, err); };
        bookingCbs.push(send);
        cb(demoBookings(u ? u.uid : null), null);
        return function () { bookingCbs = bookingCbs.filter(function (f) { return f !== send; }); };
      }
      if (!u) { cb([], null); return function () {}; }
      var stopB = null;
      loadSdk().then(function (S) {
        stopB = S.dbLib.onSnapshot(
          S.dbLib.query(S.dbLib.collection(S.db, 'bookings'), S.dbLib.where('ownerUid', '==', u.uid)),
          function (snap) {
            cb(snap.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }), null);
          }, function (err) { cb([], friendly(err)); });
      }).catch(function (err) { cb([], friendly(err)); });
      return function () { if (stopB) stopB(); };
    },

    /* served, or cancelled by the business (which frees the seat again) */
    setBookingStatus: function (listing, booking, status) {
      if (!booking || !booking.id) return Promise.resolve();
      var now = new Date().toISOString();
      var slotRef = booking.slotId || '';
      /* demo records are the live objects: read the old status before it is
         overwritten, or a cancel would never give the place back */
      var wasCancelled = booking.status === 'cancelled';
      if (MODE === 'demo') {
        var s = loadState();
        var b = (s.bookings || []).filter(function (x) { return x.id === booking.id; })[0];
        if (b) { b.status = status; b.updatedAt = now; }
        var sl = s.slots[slotRef];
        if (sl && status === 'cancelled' && !wasCancelled) sl.taken = Math.max(0, (Number(sl.taken) || 0) - 1);
        persist();
        return Promise.resolve();
      }
      return loadSdk().then(function (S) {
        var bRef = S.dbLib.doc(S.db, 'bookings', booking.id);
        var sRef = S.dbLib.doc(S.db, 'slots', slotRef);
        return S.dbLib.runTransaction(S.db, function (tx) {
          return tx.get(sRef).then(function (snap) {
            tx.update(bRef, { status: status, updatedAt: now });
            if (snap.exists() && status === 'cancelled' && !wasCancelled) {
              var sl = snap.data() || {};
              tx.update(sRef, { taken: Math.max(0, (Number(sl.taken) || 0) - 1), updatedAt: now });
            }
            return null;
          });
        });
      }).catch(function (err) { throw friendly(err); });
    },

    /* ---- patient saved clinics ---- */
    toggleSaved: function (clinicId) {
      var u = currentUser();
      if (!u) return Promise.resolve(false);
      var saved = (u.saved || []).slice();
      var idx = saved.indexOf(clinicId);
      if (idx > -1) saved.splice(idx, 1); else saved.push(clinicId);

      if (MODE === 'demo') {
        var s = loadState();
        var row = s.users.filter(function (x) { return x.uid === u.uid; })[0];
        if (row) row.saved = saved;
        try { localStorage.setItem(DEMO_KEY, JSON.stringify(s)); } catch (e) {}
        authCbs.forEach(function (cb) { try { cb(currentUser()); } catch (e) {} });
        return Promise.resolve(idx === -1);
      }
      return loadSdk().then(function (S) {
        return S.dbLib.updateDoc(S.dbLib.doc(S.db, 'users', u.uid), { saved: saved });
      }).then(function () {
        fbUser.saved = saved;
        authCbs.forEach(function (cb) { try { cb(fbUser); } catch (e) {} });
        return idx === -1;
      }).catch(function (err) { throw friendly(err); });
    },

    /* ---- the people a partner put in charge of updating ----
       A partner may run several businesses from one account, and the person at
       the counter may be the one who knows the wait. The account stays the
       partner's; these are the names they pick from when they save, and the
       history keeps the name with the update. They live on the account, so a
       name added once is there for every business the account holds. */
    setStaff: function (names) {
      var clean = (names || []).map(function (n) { return String(n || '').trim(); })
        .filter(Boolean).slice(0, 20);
      var u = currentUser();
      if (!u) return Promise.reject(new Error('Sign in first.'));
      if (MODE === 'demo') {
        var s = loadState();
        var row = s.users.filter(function (x) { return x.uid === u.uid; })[0];
        if (row) row.staff = clean;
        persist();
        authCbs.forEach(function (cb) { try { cb(currentUser()); } catch (e) {} });
        return Promise.resolve(clean);
      }
      return loadSdk().then(function (S) {
        return S.dbLib.updateDoc(S.dbLib.doc(S.db, 'users', u.uid), { staff: clean });
      }).then(function () {
        fbUser.staff = clean;
        authCbs.forEach(function (cb) { try { cb(fbUser); } catch (e) {} });
        return clean;
      }).catch(function (err) { throw friendly(err); });
    }
  };

  function setField(id, patch) {
    if (MODE === 'demo') {
      var s = loadState();
      var c = s.clinics.filter(function (x) { return x.id === id; })[0];
      if (!c) return Promise.reject(new Error('That clinic no longer exists.'));
      Object.assign(c, patch, { updatedAt: new Date().toISOString() });
      persist();
      return Promise.resolve();
    }
    return loadSdk().then(function (S) {
      return S.dbLib.updateDoc(S.dbLib.doc(S.db, 'clinics', id), patch);
    }).catch(function (err) { throw friendly(err); });
  }

  function ensureProfilePromise(U) {
    return new Promise(function (resolve, reject) {
      loadSdk().then(function (S) {
        ensureProfile(U);
        /* ensureProfile fills fbUser asynchronously; wait for it */
        var tries = 0;
        (function poll() {
          if (fbUser && fbUser.uid === U.uid) return resolve(fbUser);
          if (tries++ > 60) return reject(new Error('Signed in, but the profile did not load. Try reloading.'));
          setTimeout(poll, 50);
        })();
      }).catch(reject);
    });
  }

  window.FB = FB;
})();
