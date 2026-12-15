# Kalo Dental website

A single-page website for the clinic, with an admin panel, a booking system and license protection. It runs on Node 18 or newer and needs no npm packages.

## Files
- `index.html`: the website and admin panel. Opened on its own (for example in the artifact viewer), it runs in demo mode and saves data in the browser only.
- `server.js`: the backend. It saves content and appointments in `data.json`, handles admin login and checks the license.
- `license-gen.js`: **vendor only.** It creates license keys. Do not put it on the client's server.

## Create a license key (on your own machine)
```bash
LICENSE_SECRET='your-long-private-secret' node license-gen.js kalodental.com 2027-12-31 Pro
```
The key is tied to a domain (including its subdomains) and an expiry date. Without a valid key, the website shows a "Website locked" page.

## Deploy on an Oracle Cloud Always Free VM (Ubuntu)
1. Create the VM. In the VCN security list, add ingress rules for TCP ports 80 and 443 from 0.0.0.0/0.
2. Copy the files to the VM (run this from your machine):
```bash
ssh ubuntu@VM_IP "mkdir -p ~/kalo" && scp index.html server.js ubuntu@VM_IP:~/kalo/
```
3. On the VM, install Node and Nginx and open the ports:
```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt install -y nodejs nginx
sudo iptables -I INPUT -p tcp --dport 80 -j ACCEPT && sudo iptables -I INPUT -p tcp --dport 443 -j ACCEPT && sudo netfilter-persistent save
```
4. On the VM, run the site as a service:
```bash
sudo tee /etc/systemd/system/kalo.service >/dev/null <<'S'
[Unit]
Description=Kalo Dental
After=network.target
[Service]
WorkingDirectory=/home/ubuntu/kalo
ExecStart=/usr/bin/node server.js
Restart=always
User=ubuntu
Environment=PORT=3000
Environment=LICENSE_SECRET=your-long-private-secret
Environment=LICENSE_KEY=PASTE_KEY_HERE
Environment=ADMIN_PASSWORD=choose-a-strong-one
[Install]
WantedBy=multi-user.target
S
sudo systemctl daemon-reload && sudo systemctl enable --now kalo
```
5. On the VM, set up Nginx as a reverse proxy and add free SSL:
```bash
sudo tee /etc/nginx/sites-available/default >/dev/null <<'N'
server { listen 80; server_name kalodental.com www.kalodental.com;
  location / { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $remote_addr; } }
N
sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx && sudo certbot --nginx -d kalodental.com -d www.kalodental.com
```
Point the domain's DNS A record to the VM's IP address before running certbot.

## Notes
- `ADMIN_PASSWORD` is used only on the first start. After that, change the password from the admin panel.
- Back up `data.json` regularly. It holds all content and appointments.
- `LICENSE_SECRET` is visible on the server, so a technical client could generate their own keys. For strict control, check licenses from a server that you host yourself.
