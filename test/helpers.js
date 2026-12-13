// Utilitaires de test partagés.
async function expectRevert(promise, hint) {
  try {
    await promise;
  } catch (e) {
    const msg = (e.message || "") + " " + JSON.stringify(e.data || {});
    assert(/revert/i.test(msg), "attendu un revert, reçu : " + e.message);
    if (hint && /^\w+\(.*\)$/.test(hint)) {
      // Erreur personnalisée (ex. "VoteInProgress()") : Truffle ne sait pas toujours la décoder,
      // on compare donc son sélecteur (4 premiers octets de keccak256 de la signature).
      const selector = web3.eth.abi.encodeFunctionSignature(hint);
      assert(msg.includes(selector), `attendu l'erreur ${hint} (${selector}), reçu : ${msg}`);
    } else if (hint) {
      assert(msg.includes(hint), `attendu '${hint}' dans : ${e.message}`);
    }
    return;
  }
  assert.fail("la transaction aurait dû être refusée");
}

const Choice = { None: 0, Pour: 1, Contre: 2, Abstention: 3 };
const Status = { EnCours: 0, Approuvee: 1, Rejetee: 2, Cloturee: 3 };

module.exports = { expectRevert, Choice, Status };
