# Open vSwitch Control

Interface web légère et autonome permettant d'administrer visuellement les bridges, ports, VLANs et interfaces réseau Open vSwitch (OVS) sur un système hôte Linux.

Conçue comme une alternative graphique directe aux commandes répétitives `ovs-vsctl`, `ovs-ofctl` et `ip`, l'application est empaquetée dans un conteneur Docker unique qui communique directement avec le démon OVSDB et la pile réseau du noyau de l'hôte.

## Fonctionnalités

- **Tableau de bord et topologie :** visualisation en temps réel des bridges OVS, de leurs ports, interfaces attachées, adresses MAC, états opérationnels (`UP`/`DOWN`) et arborescence logique.
- **Gestion des bridges (L2) :** création et suppression de bridges, configuration du `fail-mode` (`standalone` ou `secure`) et activation des protocoles `STP` et `RSTP`.
- **Gestion des ports et VLANs :** attachement d'interfaces physiques ou virtuelles, configuration en mode `Access` (tag VLAN 802.1Q) ou `Trunk` (liste de VLANs autorisés ou tous), et isolation rapide sur le VLAN `999` (Blackhole).
- **Routage inter-VLAN (L3 / SVI) :** création de ports virtuels internes (`type=internal`), attribution et suppression d'adresses IPv4/IPv6 (CIDR) et activation/désactivation du routage noyau `net.ipv4.ip_forward`.
- **Interconnexion et virtualisation :** création de paires de ports `patch` entre deux bridges OVS et génération de paires d'interfaces `veth` pour relier des namespaces, conteneurs ou machines virtuelles.
- **Tables de flux OpenFlow :** inspection des règles actives (`ovs-ofctl dump-flows`), ajout de règles personnalisées et réinitialisation vers le comportement L2 standard.
- **Journal d'audit système :** console intégrée affichant l'historique horodaté des commandes système exécutées en arrière-plan.

## Architecture technique

- **Backend :** Python 3.12, FastAPI, Uvicorn (validation des entrées via Pydantic et exécution sécurisée sans shell intermédiaire).
- **Frontend :** HTML5, JavaScript (ES6+), Tailwind CSS (thème sombre par défaut avec bascule vers thème clair).
- **Intégration système :** le conteneur embarque uniquement les outils clients (`openvswitch-switch` et `iproute2`). Il accède au socket Unix `/var/run/openvswitch/db.sock` de l'hôte par volume monté et opère dans l'espace de noms réseau de l'hôte (`network_mode: host`) avec la capacité `NET_ADMIN`.

## Structure du projet

```text
ovs-webui/
├── Dockerfile
├── docker-compose.yml
├── requirements.txt
└── app/
    ├── main.py              # API FastAPI, logique OVS/iproute2 et journal d'audit
    └── static/
        ├── index.html       # Interface utilisateur et modales de configuration
        └── app.js           # Logique client, rendu DOM et appels API
