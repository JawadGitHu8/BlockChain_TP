const WhitelistRegistry = artifacts.require("WhitelistRegistry");
const TantiemeToken = artifacts.require("TantiemeToken");
const AGVoting = artifacts.require("AGVoting");
const ReentrantTokenMock = artifacts.require("ReentrantTokenMock");
const { expectRevert, Choice, Status } = require("./helpers");

contract("Copropriété – AG", (accounts) => {
  const [syndic, alice, bob, carol, dave, outsider, newSyndic] = accounts;
  let registry, token, voting;

  // Déploiement frais avant chaque test : alice 300, bob 250, carol 250, dave 200 (total 1000)
  beforeEach(async () => {
    registry = await WhitelistRegistry.new(syndic);
    token = await TantiemeToken.new(registry.address);
    voting = await AGVoting.new(registry.address, token.address, "RC-75-2024-000123", "12 rue de la Paix, 75002 Paris", "AG-2026-001");
    await token.setVotingEngine(voting.address, { from: syndic });
    await registry.setVotingEngine(voting.address, { from: syndic });
    const owners = [alice, bob, carol, dave];
    await registry.addCoproprietaires(owners, [300, 250, 250, 200], { from: syndic });
    await token.distribute(owners, { from: syndic });
  });

  const voteAs = async (who, id, choice) => {
    const bal = await token.balanceOf(who);
    await token.approve(voting.address, bal, { from: who });
    return voting.vote(id, choice, { from: who });
  };
  const results = async (id) => {
    const r = await voting.getResults(id);
    return [r.pour, r.contre, r.abstention].map((x) => x.toNumber());
  };

  describe("Informations de la copropriété", () => {
    it("expose immatriculation, adresse et référence d'AG", async () => {
      assert.equal(await voting.numeroImmatriculation(), "RC-75-2024-000123");
      assert.equal(await voting.adresseBien(), "12 rue de la Paix, 75002 Paris");
      assert.equal(await voting.referenceAG(), "AG-2026-001");
    });
  });

  describe("Rôles, ownership et whitelist", () => {
    it("le déployeur est owner, syndic et admin", async () => {
      assert.equal(await registry.owner(), syndic);
      assert.isTrue(await registry.isSyndic(syndic));
      assert.isTrue(await registry.hasRole(await registry.DEFAULT_ADMIN_ROLE(), syndic));
    });

    it("les copropriétaires inscrits ont COPROPRIETAIRE_ROLE et leurs tantièmes", async () => {
      assert.isTrue(await registry.isCoproprietaire(alice));
      assert.equal((await registry.tantiemesOf(alice)).toNumber(), 300);
      assert.equal((await registry.totalTantiemes()).toNumber(), 1000);
    });

    it("seul le syndic gère la whitelist", async () => {
      await expectRevert(registry.addCoproprietaire(outsider, 10, { from: alice }));
      await expectRevert(registry.removeCoproprietaire(alice, { from: alice }));
    });

    it("refuse adresse nulle, 0 tantième et doublon", async () => {
      await expectRevert(registry.addCoproprietaire("0x0000000000000000000000000000000000000000", 10, { from: syndic }));
      await expectRevert(registry.addCoproprietaire(outsider, 0, { from: syndic }));
      await expectRevert(registry.addCoproprietaire(alice, 10, { from: syndic }));
    });

    it("passage de relais : transferOwnership déplace owner et rôles", async () => {
      await registry.transferOwnership(newSyndic, { from: syndic });
      assert.equal(await registry.owner(), newSyndic);
      assert.isTrue(await registry.isSyndic(newSyndic));
      assert.isFalse(await registry.isSyndic(syndic));
      await expectRevert(registry.addCoproprietaire(outsider, 10, { from: syndic }));
      await registry.addCoproprietaire(outsider, 10, { from: newSyndic });
    });

    it("renounceOwnership est désactivé", async () => {
      await expectRevert(registry.renounceOwnership({ from: syndic }));
    });

    it("faille 3 : grantRole, revokeRole et renounceRole sont bloqués", async () => {
      const SYNDIC = await registry.SYNDIC_ROLE();
      const COPRO = await registry.COPROPRIETAIRE_ROLE();
      const ADMIN = await registry.DEFAULT_ADMIN_ROLE();
      await expectRevert(registry.grantRole(SYNDIC, carol, { from: syndic }), "RoleManagedByRegistry()");
      await expectRevert(registry.grantRole(ADMIN, carol, { from: syndic }), "RoleManagedByRegistry()");
      await expectRevert(registry.grantRole(COPRO, outsider, { from: syndic }), "RoleManagedByRegistry()");
      await expectRevert(registry.revokeRole(COPRO, alice, { from: syndic }), "RoleManagedByRegistry()");
      await expectRevert(registry.renounceRole(SYNDIC, syndic, { from: syndic }), "RoleManagedByRegistry()");
    });

    it("faille 3 : après le passage de relais, il n'existe qu'un seul syndic", async () => {
      await registry.transferOwnership(newSyndic, { from: syndic });
      for (const a of [syndic, alice, bob, carol, dave, outsider]) {
        assert.isFalse(await registry.isSyndic(a), a + " ne doit pas être syndic");
      }
      assert.isTrue(await registry.isSyndic(newSyndic));
    });

    it("le moteur de vote du registre ne peut être défini qu'une fois", async () => {
      await expectRevert(registry.setVotingEngine(outsider, { from: syndic }), "EngineAlreadySet()");
    });
  });

  describe("Token ERC-20 de tantièmes", () => {
    it("1 jeton = 1 tantième, 0 décimale, supply = total des tantièmes", async () => {
      assert.equal((await token.decimals()).toNumber(), 0);
      assert.equal((await token.balanceOf(alice)).toNumber(), 300);
      assert.equal((await token.totalSupply()).toNumber(), 1000);
    });

    it("la distribution est idempotente et réservée au syndic", async () => {
      await token.distribute([alice], { from: syndic });
      assert.equal((await token.balanceOf(alice)).toNumber(), 300);
      await expectRevert(token.distribute([bob], { from: alice }));
    });

    it("distribute refuse une adresse hors whitelist", async () => {
      await expectRevert(token.distribute([outsider], { from: syndic }));
    });

    it("transfert vers une adresse non whitelistée : refusé", async () => {
      await expectRevert(token.transfer(outsider, 10, { from: alice }));
    });

    it("faille 2 : transfert entre copropriétaires refusé (transfer et transferFrom)", async () => {
      await expectRevert(token.transfer(bob, 300, { from: alice }), "TransferRestricted(address,address)");
      await token.approve(bob, 300, { from: alice });
      await expectRevert(token.transferFrom(alice, bob, 300, { from: bob }), "TransferRestricted(address,address)");
      assert.equal((await token.balanceOf(bob)).toNumber(), 250, "Bob garde exactement ses tantièmes");
    });

    it("le moteur de vote ne peut être défini qu'une fois", async () => {
      await expectRevert(token.setVotingEngine(outsider, { from: syndic }));
    });
  });

  describe("Vote", () => {
    let id;
    beforeEach(async () => {
      await voting.createResolution("Ravalement de la façade", { from: syndic });
      id = 1;
    });

    it("seul le syndic crée une résolution (titre non vide)", async () => {
      await expectRevert(voting.createResolution("x", { from: alice }));
      await expectRevert(voting.createResolution("", { from: syndic }));
    });

    it("état initial : En cours, aucun suffrage", async () => {
      const r = await voting.getResolution(id);
      assert.equal(r.title, "Ravalement de la façade");
      assert.equal(r.status.toNumber(), Status.EnCours);
      assert.deepEqual(await results(id), [0, 0, 0]);
    });

    it("le vote dépose les jetons sur le contrat et compte le poids", async () => {
      const receipt = await voteAs(alice, id, Choice.Pour);
      assert.equal(receipt.logs[0].event, "VoteCast");
      assert.equal((await token.balanceOf(alice)).toNumber(), 0);
      assert.equal((await token.balanceOf(voting.address)).toNumber(), 300);
      assert.deepEqual(await results(id), [300, 0, 0]);
    });

    it("totaux Pour / Contre / Abstention", async () => {
      await voteAs(alice, id, Choice.Pour);
      await voteAs(bob, id, Choice.Contre);
      await voteAs(carol, id, Choice.Abstention);
      assert.deepEqual(await results(id), [300, 250, 250]);
    });

    it("double vote refusé", async () => {
      await voteAs(alice, id, Choice.Pour);
      await expectRevert(voting.vote(id, Choice.Contre, { from: alice }));
    });

    it("vote hors whitelist refusé", async () => {
      await expectRevert(voting.vote(id, Choice.Pour, { from: outsider }));
    });

    it("vote sans approve refusé", async () => {
      await expectRevert(voting.vote(id, Choice.Pour, { from: alice }));
    });

    it("choix invalide et résolution inconnue refusés", async () => {
      await expectRevert(voting.vote(id, Choice.None, { from: alice }));
      await expectRevert(voting.vote(99, Choice.Pour, { from: alice }));
    });

    it("pas de vote après clôture", async () => {
      await voting.closeResolution(id, 0, { from: syndic });
      await expectRevert(voteAs(alice, id, Choice.Pour));
    });
  });

  describe("Clôture et restitution", () => {
    let id;
    beforeEach(async () => {
      await voting.createResolution("Remplacement de l'interphone", { from: syndic });
      id = 1;
    });

    it("seul le syndic clôture, une seule fois", async () => {
      await expectRevert(voting.closeResolution(id, 0, { from: alice }));
      await voting.closeResolution(id, 0, { from: syndic });
      await expectRevert(voting.closeResolution(id, 0, { from: syndic }));
    });

    it("Pour > Contre : approuvée, jetons restitués, résolution clôturée", async () => {
      await voteAs(alice, id, Choice.Pour);
      await voteAs(bob, id, Choice.Contre);
      await voteAs(dave, id, Choice.Abstention);
      const receipt = await voting.closeResolution(id, 0, { from: syndic });
      const closed = receipt.logs.find((l) => l.event === "ResolutionClosed");
      assert.isTrue(closed.args.approved);

      const r = await voting.getResolution(id);
      assert.isTrue(r.approved);
      assert.equal(r.status.toNumber(), Status.Cloturee); // tout restitué en un lot
      assert.equal((await token.balanceOf(alice)).toNumber(), 300);
      assert.equal((await token.balanceOf(bob)).toNumber(), 250);
      assert.equal((await token.balanceOf(dave)).toNumber(), 200);
      assert.equal((await token.balanceOf(voting.address)).toNumber(), 0);
      assert.equal((await token.totalSupply()).toNumber(), 1000);
    });

    it("Contre >= Pour : rejetée (égalité = rejet, abstentions exclues)", async () => {
      await voteAs(bob, id, Choice.Pour);
      await voteAs(carol, id, Choice.Contre); // 250 vs 250
      await voteAs(alice, id, Choice.Abstention);
      await voting.closeResolution(id, 0, { from: syndic });
      assert.isFalse((await voting.getResolution(id)).approved);
    });

    it("les jetons sont réutilisables pour la résolution suivante", async () => {
      await voteAs(alice, id, Choice.Pour);
      await voting.closeResolution(id, 0, { from: syndic });
      await voting.createResolution("Travaux toiture", { from: syndic });
      await voteAs(alice, 2, Choice.Contre);
      assert.deepEqual(await results(2), [0, 300, 0]);
    });

    it("le résultat reste lisible après clôture (PV)", async () => {
      await voteAs(alice, id, Choice.Pour);
      await voting.closeResolution(id, 0, { from: syndic });
      assert.deepEqual(await results(id), [300, 0, 0]);
    });

    it("faille 1 : inscription, retrait et distribution refusés pendant un vote", async () => {
      await voteAs(alice, id, Choice.Pour);
      await expectRevert(registry.removeCoproprietaire(alice, { from: syndic }), "VoteInProgress()");
      await expectRevert(registry.addCoproprietaire(outsider, 300, { from: syndic }), "VoteInProgress()");
      await expectRevert(registry.addCoproprietaires([outsider], [300], { from: syndic }), "VoteInProgress()");
      await expectRevert(token.distribute([alice], { from: syndic }), "VoteInProgress()");
      assert.equal((await voting.openResolutions()).toNumber(), 1);
      await voting.closeResolution(id, 0, { from: syndic });
      assert.equal((await voting.openResolutions()).toNumber(), 0);
      await registry.addCoproprietaire(outsider, 300, { from: syndic }); // de nouveau permis
    });

    it("faille 1 : un lot vendu ne peut plus voter deux fois", async () => {
      await voteAs(alice, id, Choice.Pour); // le vendeur vote avec 300
      await expectRevert(registry.removeCoproprietaire(alice, { from: syndic }), "VoteInProgress()");
      await expectRevert(registry.addCoproprietaire(outsider, 300, { from: syndic }), "VoteInProgress()");
      await expectRevert(voting.vote(id, Choice.Pour, { from: outsider })); // l'acheteur ne peut pas voter
      assert.deepEqual(await results(id), [300, 0, 0]);
    });

    it("retiré après la clôture mais avant sa restitution : ses jetons sont détruits", async () => {
      await voteAs(alice, id, Choice.Pour);
      await voteAs(bob, id, Choice.Contre);
      await voting.closeResolution(id, 1, { from: syndic }); // alice restituée, bob en attente
      await registry.removeCoproprietaire(bob, { from: syndic }); // plus aucun vote ouvert
      const receipt = await voting.processReturns(id, 10);
      assert(receipt.logs.some((l) => l.event === "TokensBurned"));
      assert.equal((await token.balanceOf(bob)).toNumber(), 0);
      assert.equal((await token.totalSupply()).toNumber(), 750);
    });

    it("burnRemoved détruit le solde d'un ex-copropriétaire", async () => {
      await voting.closeResolution(id, 0, { from: syndic }); // plus de vote ouvert
      await expectRevert(token.burnRemoved(alice, { from: syndic })); // encore inscrit
      await registry.removeCoproprietaire(alice, { from: syndic });
      await token.burnRemoved(alice, { from: syndic });
      assert.equal((await token.totalSupply()).toNumber(), 700);
    });

    it("restitution par lots : closeResolution(1) puis processReturns puis Cloturee", async () => {
      await voteAs(alice, id, Choice.Pour);
      await voteAs(bob, id, Choice.Pour);
      await voteAs(carol, id, Choice.Contre);
      await voting.closeResolution(id, 1, { from: syndic }); // un seul votant traité
      let r = await voting.getResolution(id);
      assert.equal(r.status.toNumber(), Status.Approuvee, "pas encore Cloturee");
      assert.equal((await voting.pendingReturns(id)).toNumber(), 2);
      assert.equal((await token.balanceOf(alice)).toNumber(), 300);
      assert.equal((await token.balanceOf(bob)).toNumber(), 0);

      await voting.processReturns(id, 1, { from: outsider }); // permissionless
      assert.equal((await token.balanceOf(bob)).toNumber(), 250);
      await voting.processReturns(id, 10, { from: outsider });
      r = await voting.getResolution(id);
      assert.equal(r.status.toNumber(), Status.Cloturee);
      assert.equal((await token.balanceOf(voting.address)).toNumber(), 0);
      await expectRevert(voting.processReturns(id, 10)); // plus rien à traiter
    });

    it("claimBack (pull) : un votant récupère ses jetons avant la fin du lot", async () => {
      await voteAs(alice, id, Choice.Pour);
      await voteAs(bob, id, Choice.Pour);
      await voting.closeResolution(id, 1, { from: syndic }); // alice restituée, bob en attente
      await voting.claimBack(id, { from: bob });
      assert.equal((await token.balanceOf(bob)).toNumber(), 250);
      await voting.processReturns(id, 10); // curseur au bout -> Cloturee, aucun double paiement
      assert.equal((await voting.getResolution(id)).status.toNumber(), Status.Cloturee);
      assert.equal((await token.balanceOf(bob)).toNumber(), 250);
      assert.equal((await token.totalSupply()).toNumber(), 1000);
    });

    it("claimBack : refusé tant que le vote est en cours, et sans dépôt", async () => {
      await voteAs(alice, id, Choice.Pour);
      await expectRevert(voting.claimBack(id, { from: alice }));
      await voting.closeResolution(id, 0, { from: syndic });
      await expectRevert(voting.claimBack(id, { from: alice })); // déjà restitué
    });
  });

  describe("Réentrance", () => {
    it("une tentative de réentrance pendant la restitution est bloquée", async () => {
      const mock = await ReentrantTokenMock.new();
      const v = await AGVoting.new(registry.address, mock.address, "RC", "adresse", "AG");
      await v.createResolution("Test réentrance", { from: syndic });
      await mock.setBalance(alice, 100);
      await mock.configure(v.address, 1);
      await v.vote(1, Choice.Pour, { from: alice });
      await v.closeResolution(1, 0, { from: syndic });
      assert.isTrue(await mock.blocked(), "la réentrance doit être rejetée");
      assert.isFalse(await mock.reentered(), "la réentrance ne doit jamais réussir");
      assert.equal((await mock.balanceOf(alice)).toNumber(), 100);
    });
  });

  describe("Gas (affiché pour la présentation)", () => {
    it("coût de clôture avec N votants", async () => {
      const n = Math.min(accounts.length - 3, 30);
      const voters = accounts.slice(7, 7 + n);
      if (voters.length === 0) return; // pas assez de comptes : lancer ganache avec -a 40
      await registry.addCoproprietaires(voters, voters.map(() => 10), { from: syndic });
      await token.distribute(voters, { from: syndic });
      await voting.createResolution("Gas", { from: syndic });
      for (const v of voters) await voteAs(v, 1, Choice.Pour);
      const rc = await voting.closeResolution(1, 0, { from: syndic });
      console.log(`      closeResolution avec ${n} votants : ${rc.receipt.gasUsed} gas (~${Math.round(rc.receipt.gasUsed / n)} gas/votant)`);
      assert.equal((await voting.getResolution(1)).status.toNumber(), Status.Cloturee);
    });
  });
});
