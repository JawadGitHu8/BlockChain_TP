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

  async connect() {
    try {
      App.clearError();
      if (!window.ethereum) throw new Error("Aucun wallet détecté : installez MetaMask.");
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
    const net = art.networks && art.networks[netId];
    if (!net) throw new Error(`${name} n'est pas déployé sur le réseau ${netId} (lancez « truffle migrate »).`);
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
    } catch (e) { App.showError(e); return false; }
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
  e.preventDefault(); const a = App.$("ownerAddr").value.trim(), t = App.$("ownerTant").value;
  if (!(await App.tx("inscription " + a.slice(0, 8), () => App.registry.addCoproprietaire(a, t)))) return;
  await App.tx("distribution des jetons", () => App.token.distribute([a]));
  App.$("ownerAddr").value = ""; App.$("ownerTant").value = "";
});
App.$("formRemove").addEventListener("submit", async (e) => {
  e.preventDefault(); const a = App.$("removeAddr").value.trim();
  if (!(await App.tx("retrait " + a.slice(0, 8), () => App.registry.removeCoproprietaire(a)))) return;
  await App.tx("destruction du solde", () => App.token.burnRemoved(a));
});
App.$("formOwnership").addEventListener("submit", (e) => {
  e.preventDefault(); const a = App.$("newSyndic").value.trim();
  if (confirm("Transférer la propriété et le rôle de syndic à " + a + " ?")) App.tx("passage de relais", () => App.registry.transferOwnership(a));
});
