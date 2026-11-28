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
```
## Prérequis
- Système hôte Linux (testé sur Pop!_OS / Ubuntu / Debian)
- Service openvswitch-switch installé et actif sur l'hôte (/var/run/openvswitch/db.sock présent)
- Docker et Docker Compose

## Installation et déploiement
1. Cloner le dépôt et se placer dans le répertoire du projet :
```bash
git clone [https://github.com/votre-utilisateur/ovs-webui.git](https://github.com/votre-utilisateur/ovs-webui.git)
cd ovs-webui
```
2. Construire et démarrer le conteneur :
```bash
docker compose up -d --build
```
3. Accéder à l'interface wzb depuis un navigateur :
```plaintext
http://localhost:8088
```

<img width="1913" height="856" alt="image" src="https://github.com/user-attachments/assets/c07ee664-915e-414a-8542-a8fa28b2ab91" />

## Configuration
Les variables d'environnement suivantes peuvent être ajustées dans ```docker-compose.yml``` :

| Variable | Description | Valeur par défaut |
| :--- | :--- | :--- |
| `OVS_DB_SOCK` | Chemin vers le socket Unix OVSDB de l'hôte | `unix:/var/run/openvswitch/db.sock` |

## Notes de sécurité
L'application nécessite le mode réseau ```host```, la capacité Linux ```NET_ADMIN``` et un accès en lecture/écriture au socket OVSDB pour administrer les interfaces réseau de la machine hôte. Elle est destinée à un usage local ou sur un réseau d'administration isolé. Pour restreindre l'accès strictement à la machine locale, modifiez l'option ```--host``` dans le ```Dockerfile``` de ```0.0.0.0``` à ```127.0.0.1```.
