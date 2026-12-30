// A WireGuard server on this computer, for the tests only: it answers on 127.0.0.1:<port> (UDP),
// and inside its tunnel has a web page at http://100.64.0.1/. It prints the client's
// configuration as one JSON line, then runs until stdin closes.
package main

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"

	"golang.org/x/crypto/curve25519"
	"golang.zx2c4.com/wireguard/conn"
	"golang.zx2c4.com/wireguard/device"
	"golang.zx2c4.com/wireguard/tun/netstack"
)

func pair() (private, public []byte) {
	private = make([]byte, 32)
	rand.Read(private)
	public, _ = curve25519.X25519(private, curve25519.Basepoint)
	return
}

func main() {
	port := flag.Int("port", 51999, "UDP port")
	flag.Parse()
	serverKey, serverPub := pair()
	clientKey, clientPub := pair()

	t, n, err := netstack.CreateNetTUN([]netip.Addr{netip.MustParseAddr("100.64.0.1")}, nil, 1420)
	if err != nil {
		panic(err)
	}
	d := device.NewDevice(t, conn.NewDefaultBind(), device.NewLogger(device.LogLevelSilent, ""))
	d.IpcSet(fmt.Sprintf("private_key=%s\nlisten_port=%d\npublic_key=%s\nallowed_ip=100.64.0.2/32\n", hex.EncodeToString(serverKey), *port, hex.EncodeToString(clientPub)))
	d.Up()

	ln, err := n.ListenTCP(&net.TCPAddr{Port: 80})
	if err != nil {
		panic(err)
	}
	go http.Serve(ln, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("content-type", "text/html")
		fmt.Fprintf(w, "<!doctype html><title>/tunnel</title><h1>Through the tunnel</h1>")
	}))

	conf := fmt.Sprintf("[Interface]\nPrivateKey = %s\nAddress = 100.64.0.2/32\nDNS = 100.64.0.1\n\n[Peer]\nPublicKey = %s\nAllowedIPs = 0.0.0.0/0\nEndpoint = 127.0.0.1:%d\nPersistentKeepalive = 25\n",
		base64.StdEncoding.EncodeToString(clientKey), base64.StdEncoding.EncodeToString(serverPub), *port)
	b, _ := json.Marshal(map[string]string{"conf": conf})
	os.Stdout.Write(append(b, '\n'))
	io.Copy(io.Discard, os.Stdin)
	d.Close()
}
