/* dApp AG de copropriété – ethers v6 + artefacts Truffle (build/contracts), même principe que le TP Election. */
const STATUS = ["En cours", "Approuvée", "Rejetée", "Clôturée"];
const STATUS_CLASS = ["info", "success", "danger", "default"];
const CHOICE = { Pour: 1, Contre: 2, Abstention: 3 };
// Erreurs personnalisées des contrats -> message lisible (ethers v6 les décode via l'ABI : e.revert.name)
const ERRORS = {
  VoteInProgress: "Impossible pendant un vote en cours : clôturez d'abord la résolution ouverte.",
  TransferRestricted: "Les jetons ne peuvent être envoyés qu'au contrat de vote.",
  RoleManagedByRegistry: "Les rôles se gèrent uniquement par la liste blanche et le passage de relais.",
  AlreadyVoted: "Vous avez déjà voté sur cette résolution.",
  NotWhitelisted: "Cette adresse n'est pas sur la liste blanche.",
  NotSyndic: "Action réservée au syndic.",
  NotCoproprietaire: "Action réservée aux copropriétaires inscrits.",
  NoTokens: "Aucun jeton à déposer.",
  WrongStatus: "Action impossible dans l'état actuel de la résolution.",
  EmptyTitle: "L'intitulé de la résolution est vide.",
};

const App = {
  provider: null, signer: null, account: null,
  registry: null, token: null, voting: null,
  isSyndic: false, isCopro: false, busy: false,

  $: (id) => document.getElementById(id),
  esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),

  log(msg) {
    const el = App.$("log");
    el.textContent = `[${new Date().toLocaleTimeString()}] ${msg}\n` + el.textContent;
  },
  showError(e) {
    const name = e && e.revert && e.revert.name;
    const m = (name && ERRORS[name]) || (e && (e.reason || e.shortMessage || e.message)) || String(e);
    const box = App.$("error");
    box.textContent = m; box.style.display = "block";
    App.log("Erreur : " + m);
  },
  clearError() { App.$("error").style.display = "none"; },

  // Bascule MetaMask sur Ganache local (Chain ID 1337) ; propose d'ajouter le réseau s'il est inconnu.
  async useLocalChain() {
    const chainId = "0x539"; // 1337 en hexadécimal
    if ((await window.ethereum.request({ method: "eth_chainId" })) === chainId) return;
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
    } catch (e) {
      const unknown = e.code === 4902 || (e.data && e.data.originalError && e.data.originalError.code === 4902);
      if (!unknown) throw e;
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [{ chainId, chainName: "Ganache (local)", rpcUrls: ["http://127.0.0.1:7545"],
                   nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 } }],
      });
    }
  },

  async connect() {
    try {
      App.clearError();
      if (!window.ethereum) throw new Error("Aucun wallet détecté : installez MetaMask.");
      await App.useLocalChain();
      App.provider = new ethers.BrowserProvider(window.ethereum);
      await App.provider.send("eth_requestAccounts", []);
      App.signer = await App.provider.getSigner();
      App.account = await App.signer.getAddress();

      const netId = String(await App.provider.send("net_version", []));
      App.registry = await App.load("WhitelistRegistry", netId);
      App.token = await App.load("TantiemeToken", netId);
      App.voting = await App.load("AGVoting", netId);

      window.ethereum.on && window.ethereum.on("accountsChanged", () => location.reload());
      window.ethereum.on && window.ethereum.on("chainChanged", () => location.reload());

      App.$("connect").style.display = "none";
      App.$("app").style.display = "block";
      App.$("account").textContent = App.account;
      await App.render();
      setInterval(() => !App.busy && App.render().catch(console.warn), 4000);
    } catch (e) { App.showError(e); }
  },

  async load(name, netId) {
    const art = await (await fetch(name + ".json")).json();
    let net = art.networks && art.networks[netId];
    // Ganache annonce un numéro de réseau aléatoire (net_version), alors que certains portefeuilles
    // (Trust Wallet…) répondent 1337. Sur le réseau local, on prend le dernier déploiement Truffle.
    const chainId = await window.ethereum.request({ method: "eth_chainId" });
    if (!net && chainId === "0x539" && art.networks) {
      const ids = Object.keys(art.networks);
      if (ids.length) net = art.networks[ids[ids.length - 1]];
    }
    if (!net) throw new Error(`${name} n'est pas déployé sur le réseau ${netId} (lancez « truffle migrate »).`);
    const code = await App.provider.getCode(net.address);
    if (code === "0x") throw new Error(`${name} introuvable à ${net.address} : relancez « truffle migrate ».`);
    return new ethers.Contract(net.address, art.abi, App.signer);
  },

  async render() {
    const v = App.voting;
    const [num, adr, ref] = await Promise.all([v.numeroImmatriculation(), v.adresseBien(), v.referenceAG()]);
    App.$("coproInfo").textContent = `Immatriculation ${num} · ${adr} · Réf. AG ${ref}`;

    [App.isSyndic, App.isCopro] = await Promise.all([App.registry.isSyndic(App.account), App.registry.isCoproprietaire(App.account)]);
    const [bal, supply, tant] = await Promise.all([App.token.balanceOf(App.account), App.token.totalSupply(), App.registry.tantiemesOf(App.account)]);
    App.$("balance").textContent = bal; App.$("totalSupply").textContent = supply; App.$("myTantiemes").textContent = tant;
    App.$("roles").innerHTML =
      (App.isSyndic ? '<span class="label label-warning badge-role">SYNDIC</span>' : "") +
      (App.isCopro ? '<span class="label label-primary badge-role">COPROPRIÉTAIRE</span>' : "") +
      (!App.isSyndic && !App.isCopro ? '<span class="label label-default">Non inscrit : lecture seule</span>' : "");
    App.$("syndicPanel").style.display = App.isSyndic ? "block" : "none";

    const count = Number(await v.resolutionCount());
    const rows = [];
    for (let id = count; id >= 1; id--) {
      const [info, res, dep, pending] = await Promise.all([v.getResolution(id), v.getResults(id), v.getDeposit(id, App.account), v.pendingReturns(id)]);
      const status = Number(info.status);
      const [pour, contre, abst] = [Number(res.pour), Number(res.contre), Number(res.abstention)];
      const total = pour + contre + abst || 1;
      const hasVoted = Number(dep.choice) !== 0;
      let actions = "";
      if (status === 0 && App.isCopro && !hasVoted && bal > 0n) {
        actions += ["Pour", "Contre", "Abstention"].map((c) =>
          `<button class="btn btn-xs btn-${c === "Pour" ? "success" : c === "Contre" ? "danger" : "default"}" data-act="vote" data-id="${id}" data-choice="${CHOICE[c]}">${c}</button>`).join(" ");
      } else if (hasVoted) {
        actions += `<small class="text-muted">Voté : ${["", "Pour", "Contre", "Abstention"][Number(dep.choice)]}</small> `;
      }
      if (status === 0 && App.isSyndic) actions += ` <button class="btn btn-xs btn-warning" data-act="close" data-id="${id}">Clôturer</button>`;
      if ((status === 1 || status === 2) && Number(pending) > 0) {
        actions += ` <button class="btn btn-xs btn-default" data-act="returns" data-id="${id}">Restituer (${pending})</button>`;
        if (Number(dep.amount) > 0) actions += ` <button class="btn btn-xs btn-default" data-act="claim" data-id="${id}">Récupérer mes jetons</button>`;
      }
      const verdict = status === 0 ? "" : info.approved ? ' <span class="text-success">✔</span>' : ' <span class="text-danger">✘</span>';
      rows.push(`<tr><td>${id}</td><td>${App.esc(info.title)}</td>
        <td><span class="label label-${STATUS_CLASS[status]}">${STATUS[status]}</span>${verdict}</td>
        <td class="num">${pour}</td><td class="num">${contre}</td><td class="num">${abst}</td>
        <td><div class="bar"><span class="b-pour" style="width:${pour / total * 100}%"></span><span class="b-contre" style="width:${contre / total * 100}%"></span><span class="b-abs" style="width:${abst / total * 100}%"></span></div></td>
        <td>${actions}</td></tr>`);
    }
    if (rows.length) App.$("resolutions").innerHTML = rows.join("");
  },

  // Lit une adresse saisie : retire espaces et caractères invisibles, accepte toute casse,
  // et refuse clairement ce qui n'est pas une adresse (sinon ethers tente une résolution ENS).
  addr(id) {
    const raw = App.$(id).value.replace(/[\s\u200B-\u200D\uFEFF]/g, "");
    if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) {
      App.showError(new Error("Adresse invalide : elle doit commencer par 0x suivi de 40 caractères (0-9, a-f)."));
      return null;
    }
    App.clearError();
    return ethers.getAddress(raw.toLowerCase());
  },

  // Certains portefeuilles (Trust Wallet…) ne renvoient pas le motif d'un refus (« missing revert data »).
  // On rejoue alors l'appel en lecture directement sur Ganache pour décoder l'erreur du contrat.
  async explain(e) {
    if (e && e.revert && e.revert.name) return e;
    const t = e && e.transaction;
    if (!t || !t.to || !t.data) return e;
    try {
      const rpc = new ethers.JsonRpcProvider("http://127.0.0.1:7545");
      await rpc.call({ to: t.to, data: t.data, from: App.account });
    } catch (e2) {
      const data = e2 && (e2.data || (e2.info && e2.info.error && e2.info.error.data));
      if (typeof data === "string" && data.length >= 10) {
        for (const c of [App.voting, App.registry, App.token]) {
          try { const d = c.interface.parseError(data); if (d) return { revert: { name: d.name } }; } catch (_) {}
        }
      }
    }
    return e;
  },

  // Exécute une transaction avec gestion d'état (évite le rafraîchissement concurrent).
  // Renvoie true si elle a réussi, pour n'enchaîner l'étape suivante qu'en cas de succès.
  async tx(label, fn) {
    App.busy = true; App.clearError();
    try {
      App.log(label + "…");
      const t = await fn();
      await t.wait();
      App.log(label + " ✔ (" + t.hash.slice(0, 10) + "…)");
      return true;
    } catch (e) { App.showError(await App.explain(e)); return false; }
    finally { App.busy = false; await App.render().catch(console.warn); }
  },

  async vote(id, choice) {
    const bal = await App.token.balanceOf(App.account);
    const allowance = await App.token.allowance(App.account, await App.voting.getAddress());
    if (allowance < bal) {
      const ok = await App.tx("approve " + bal + " tantièmes", () => App.token.approve(App.voting.getAddress(), bal));
      if (!ok) return;
    }
    await App.tx(`vote résolution #${id}`, () => App.voting.vote(id, choice));
  },
};

document.addEventListener("click", (ev) => {
  const b = ev.target.closest("button[data-act]");
  if (!b) return;
  const id = Number(b.dataset.id);
  switch (b.dataset.act) {
    case "vote": App.vote(id, Number(b.dataset.choice)); break;
    case "close": App.tx(`clôture #${id}`, () => App.voting.closeResolution(id, 0)); break;
    case "returns": App.tx(`restitution #${id}`, () => App.voting.processReturns(id, 50)); break;
    case "claim": App.tx(`récupération #${id}`, () => App.voting.claimBack(id)); break;
  }
});

App.$("btnConnect").addEventListener("click", App.connect);
App.$("formResolution").addEventListener("submit", (e) => {
  e.preventDefault(); const t = App.$("resTitle").value.trim();
  App.tx("création résolution", () => App.voting.createResolution(t)).then(() => (App.$("resTitle").value = ""));
});
App.$("formOwner").addEventListener("submit", async (e) => {
  e.preventDefault(); const a = App.addr("ownerAddr"), t = App.$("ownerTant").value; if (!a) return;
  if (!(await App.tx("inscription " + a.slice(0, 8), () => App.registry.addCoproprietaire(a, t)))) return;
  await App.tx("distribution des jetons", () => App.token.distribute([a]));
  App.$("ownerAddr").value = ""; App.$("ownerTant").value = "";
});
App.$("formRemove").addEventListener("submit", async (e) => {
  e.preventDefault(); const a = App.addr("removeAddr"); if (!a) return;
  if (!(await App.tx("retrait " + a.slice(0, 8), () => App.registry.removeCoproprietaire(a)))) return;
  await App.tx("destruction du solde", () => App.token.burnRemoved(a));
});
App.$("formOwnership").addEventListener("submit", (e) => {
  e.preventDefault(); const a = App.addr("newSyndic"); if (!a) return;
  if (confirm("Transférer la propriété et le rôle de syndic à " + a + " ?")) App.tx("passage de relais", () => App.registry.transferOwnership(a));
});
