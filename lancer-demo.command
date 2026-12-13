#!/bin/zsh
# Lance tout le projet AG de copropriété : installation, tests, déploiement, démo, interface.
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js n'est pas installé. Installe-le avec : brew install node"
  read "?Appuie sur Entrée pour fermer."
  exit 1
fi
echo "Node $(node -v)"

echo "\n=== 1/6 Installation des dépendances ==="
npm install || { read "?Erreur npm install. Entrée pour fermer."; exit 1; }

echo "\n=== 2/6 Démarrage de la blockchain locale (Ganache, port 7545) ==="
lsof -ti tcp:7545 | xargs kill 2>/dev/null
npx --yes ganache -p 7545 -d -a 40 > ganache.log 2>&1 &
GANACHE_PID=$!
sleep 8

echo "\n=== 3/6 Tests automatisés ==="
npx truffle test

echo "\n=== 4/6 Déploiement des contrats ==="
npx truffle migrate --reset || { kill $GANACHE_PID; read "?Erreur de déploiement. Entrée pour fermer."; exit 1; }

echo "\n=== 5/6 Inscription des 4 copropriétaires de démo ==="
npx truffle exec scripts/demo-setup.js

echo "\n=== Clés à importer dans MetaMask (réseau http://127.0.0.1:7545, Chain ID 1337) ==="
grep -A 6 "Private Keys" ganache.log
echo "(0) = syndic, (1) à (4) = copropriétaires. Clés de test uniquement."

echo "\n=== 6/6 Interface sur http://localhost:3000 (Ctrl+C pour tout arrêter) ==="
trap "kill $GANACHE_PID 2>/dev/null" EXIT
npm run dev
