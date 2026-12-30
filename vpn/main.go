// devstar-vpn: Dev Star's VPN. A SOCKS5 proxy on 127.0.0.1 that the browser engine sends
// all its connections to. It connects them directly, or through a WireGuard tunnel that
// runs here in user space (no driver, no administrator rights; only Dev Star's tabs use it).
//
// Dev Star talks to it with one JSON object per line: commands on stdin, events on stdout.
// It ends when stdin closes, so it never outlives the browser.
package main

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.zx2c4.com/wireguard/conn"
	"golang.zx2c4.com/wireguard/device"
	"golang.zx2c4.com/wireguard/tun/netstack"
)

type command struct {
	Op     string   `json:"op"`
	Conf   string   `json:"conf"`
	Hosts  []string `json:"hosts"`
	Strict bool     `json:"strict"`
}

var (
	out sync.Mutex

	mu     sync.RWMutex
	tunnel *netstack.Net
	dev    *device.Device
	// Wanted: the VPN is on. Until the tunnel works, strict blocks every connection
	// instead of letting it out directly.
	wanted bool
	strict = true
	bypass []string
	// Bumped on every up/down, so an old connect gives up quietly.
	generation int

	// The browser's open connections. When the VPN goes on or off they are all cut, so none that
	// started the other way goes on (the browser keeps connections and opens them again at once).
	live   = map[net.Conn]struct{}{}
	liveMu sync.Mutex
	// Bumped by cutAll: a connection made while it ran is cut too.
	epoch int
)

func cutAll() {
	liveMu.Lock()
	defer liveMu.Unlock()
	epoch++
	for c := range live {
		c.Close()
	}
	clear(live)
}

func send(v map[string]any) {
	out.Lock()
	defer out.Unlock()
	b, _ := json.Marshal(v)
	os.Stdout.Write(append(b, '\n'))
}

func main() {
	port := flag.Int("port", 0, "port to listen on (0: any free one)")
	flag.Parse()
	ln, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(*port))
	if err != nil {
		send(map[string]any{"ev": "fatal", "msg": err.Error()})
		os.Exit(1)
	}
	send(map[string]any{"ev": "listening", "port": ln.Addr().(*net.TCPAddr).Port})
	go serve(ln)
	go watch()

	in := bufio.NewScanner(os.Stdin)
	in.Buffer(make([]byte, 64*1024), 1024*1024)
	for in.Scan() {
		var c command
		if json.Unmarshal(in.Bytes(), &c) != nil {
			continue
		}
		switch c.Op {
		case "up":
			go up(c.Conf)
		case "down":
			down()
			send(map[string]any{"ev": "down"})
		case "bypass":
			mu.Lock()
			bypass = clean(c.Hosts)
			mu.Unlock()
		case "strict":
			mu.Lock()
			strict = c.Strict
			mu.Unlock()
		case "where":
			go where()
		}
	}
	// Dev Star has gone.
	down()
	os.Exit(0)
}

func clean(hosts []string) []string {
	var list []string
	for _, h := range hosts {
		h = strings.TrimPrefix(strings.TrimSpace(strings.ToLower(h)), "*.")
		if h != "" {
			list = append(list, h)
		}
	}
	return list
}

/* ---------------- The tunnel ---------------- */

type config struct {
	uapi string
	addrs []netip.Addr
	dns   []netip.Addr
	mtu   int
}

func key(b64 string) (string, error) {
	b, err := base64.StdEncoding.DecodeString(strings.TrimSpace(b64))
	if err != nil || len(b) != 32 {
		return "", errors.New("a key in the file is not a WireGuard key")
	}
	return hex.EncodeToString(b), nil
}

func list(v string) []string {
	var l []string
	for _, p := range strings.Split(v, ",") {
		if p = strings.TrimSpace(p); p != "" {
			l = append(l, p)
		}
	}
	return l
}

// parse reads a WireGuard .conf file, as VPN services hand them out.
func parse(text string) (*config, error) {
	c := &config{mtu: 1420}
	var iface, peers strings.Builder
	section := ""
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if i := strings.IndexAny(line, "#;"); i >= 0 {
			line = strings.TrimSpace(line[:i])
		}
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "[") {
			section = strings.ToLower(strings.Trim(line, "[] "))
			continue
		}
		name, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		name = strings.ToLower(strings.TrimSpace(name))
		value = strings.TrimSpace(value)
		switch section + "." + name {
		case "interface.privatekey":
			k, err := key(value)
			if err != nil {
				return nil, err
			}
			fmt.Fprintf(&iface, "private_key=%s\n", k)
		case "interface.address":
			for _, a := range list(value) {
				p, err := netip.ParsePrefix(a)
				if err != nil {
					addr, err2 := netip.ParseAddr(a)
					if err2 != nil {
						return nil, fmt.Errorf("the address %q is not valid", a)
					}
					p = netip.PrefixFrom(addr, addr.BitLen())
				}
				c.addrs = append(c.addrs, p.Addr())
			}
		case "interface.dns":
			for _, d := range list(value) {
				// Search domains may be listed too.
				if addr, err := netip.ParseAddr(d); err == nil {
					c.dns = append(c.dns, addr)
				}
			}
		case "interface.mtu":
			if n, err := strconv.Atoi(value); err == nil && n >= 576 && n <= 9000 {
				c.mtu = n
			}
		case "peer.publickey":
			k, err := key(value)
			if err != nil {
				return nil, err
			}
			fmt.Fprintf(&peers, "public_key=%s\n", k)
		case "peer.presharedkey":
			k, err := key(value)
			if err != nil {
				return nil, err
			}
			fmt.Fprintf(&peers, "preshared_key=%s\n", k)
		case "peer.endpoint":
			host, port, err := net.SplitHostPort(value)
			if err != nil {
				return nil, fmt.Errorf("the server address %q is not valid", value)
			}
			ips, err := net.LookupIP(host)
			if err != nil || len(ips) == 0 {
				return nil, fmt.Errorf("the server %s could not be found", host)
			}
			// IPv4 first: more networks have it.
			ip := ips[0]
			for _, x := range ips {
				if x.To4() != nil {
					ip = x
					break
				}
			}
			fmt.Fprintf(&peers, "endpoint=%s\n", net.JoinHostPort(ip.String(), port))
		case "peer.allowedips":
			for _, a := range list(value) {
				fmt.Fprintf(&peers, "allowed_ip=%s\n", a)
			}
		case "peer.persistentkeepalive":
			fmt.Fprintf(&peers, "persistent_keepalive_interval=%s\n", value)
		}
	}
	if !strings.Contains(iface.String(), "private_key=") || !strings.Contains(peers.String(), "public_key=") || !strings.Contains(peers.String(), "endpoint=") {
		return nil, errors.New("this is not a complete WireGuard configuration")
	}
	if len(c.addrs) == 0 {
		return nil, errors.New("the configuration has no Address")
	}
	if len(c.dns) == 0 {
		c.dns = []netip.Addr{netip.MustParseAddr("1.1.1.1")}
	}
	c.uapi = iface.String() + peers.String()
	return c, nil
}

func up(text string) {
	mu.Lock()
	closeTunnel()
	generation++
	mine := generation
	wanted = true
	mu.Unlock()
	cutAll()
	send(map[string]any{"ev": "connecting"})

	fail := func(msg string) {
		mu.Lock()
		defer mu.Unlock()
		if generation != mine {
			return
		}
		closeTunnel()
		send(map[string]any{"ev": "error", "msg": msg})
	}
	c, err := parse(text)
	if err != nil {
		fail(err.Error())
		return
	}
	t, n, err := netstack.CreateNetTUN(c.addrs, c.dns, c.mtu)
	if err != nil {
		fail("the tunnel could not start: " + err.Error())
		return
	}
	d := device.NewDevice(t, conn.NewDefaultBind(), device.NewLogger(device.LogLevelSilent, ""))
	if err := d.IpcSet(c.uapi); err != nil {
		d.Close()
		fail("the configuration was refused: " + err.Error())
		return
	}
	if err := d.Up(); err != nil {
		d.Close()
		fail("the tunnel could not start: " + err.Error())
		return
	}
	mu.Lock()
	if generation != mine {
		mu.Unlock()
		d.Close()
		return
	}
	dev = d
	mu.Unlock()

	// A handshake happens when something is sent: ask a name of the tunnel's DNS.
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		n.LookupContextHost(ctx, "cloudflare.com")
	}()
	deadline := time.Now().Add(12 * time.Second)
	for time.Now().Before(deadline) {
		time.Sleep(250 * time.Millisecond)
		mu.RLock()
		gone := generation != mine
		mu.RUnlock()
		if gone {
			return
		}
		if rx, _, hs := stats(d); hs > 0 && rx > 0 {
			mu.Lock()
			if generation == mine {
				tunnel = n
			}
			mu.Unlock()
			cutAll()
			send(map[string]any{"ev": "up"})
			return
		}
	}
	fail("the VPN server did not answer. It may be down, or this network may block WireGuard.")
}

func down() {
	mu.Lock()
	defer mu.Unlock()
	generation++
	wanted = false
	closeTunnel()
	go cutAll()
}

// closeTunnel: with mu held.
func closeTunnel() {
	if dev != nil {
		dev.Close()
	}
	dev = nil
	tunnel = nil
}

// stats: bytes received and sent, and when the last handshake was (unix seconds, 0: never).
func stats(d *device.Device) (rx, tx, handshake int64) {
	text, err := d.IpcGet()
	if err != nil {
		return
	}
	for _, line := range strings.Split(text, "\n") {
		name, value, _ := strings.Cut(line, "=")
		n, _ := strconv.ParseInt(value, 10, 64)
		switch name {
		case "rx_bytes":
			rx += n
		case "tx_bytes":
			tx += n
		case "last_handshake_time_sec":
			if n > handshake {
				handshake = n
			}
		}
	}
	return
}

// watch tells Dev Star how the tunnel does, and when it stops answering.
func watch() {
	for range time.Tick(2 * time.Second) {
		mu.RLock()
		d, ok := dev, tunnel != nil
		mu.RUnlock()
		if d == nil || !ok {
			continue
		}
		rx, tx, hs := stats(d)
		// WireGuard shakes hands again every two minutes while in use; much longer means the server is gone.
		stale := hs > 0 && time.Since(time.Unix(hs, 0)) > 3*time.Minute+30*time.Second
		send(map[string]any{"ev": "stats", "rx": rx, "tx": tx, "handshake": hs, "stale": stale})
	}
}

/* ---------------- Where the pages come from ---------------- */

// where asks Cloudflare which address and country the pages appear to come from.
func where() {
	client := &http.Client{Timeout: 10 * time.Second, Transport: &http.Transport{DialContext: dial, Proxy: nil}}
	res, err := client.Get("https://www.cloudflare.com/cdn-cgi/trace")
	if err != nil {
		send(map[string]any{"ev": "where", "error": err.Error()})
		return
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
	v := map[string]any{"ev": "where"}
	for _, line := range strings.Split(string(body), "\n") {
		name, value, _ := strings.Cut(line, "=")
		switch name {
		case "ip":
			v["ip"] = value
		case "loc":
			v["country"] = value
		}
	}
	send(v)
}

/* ---------------- The proxy ---------------- */

var errBlocked = errors.New("blocked: the VPN is not connected")

func skips(host string) bool {
	host = strings.ToLower(host)
	for _, b := range bypass {
		if host == b || strings.HasSuffix(host, "."+b) {
			return true
		}
	}
	return false
}

// dial connects directly, or through the tunnel while the VPN is on.
func dial(ctx context.Context, network, address string) (net.Conn, error) {
	host, _, _ := net.SplitHostPort(address)
	mu.RLock()
	n, on, block, skip := tunnel, wanted, strict, skips(host)
	mu.RUnlock()
	if skip || !on {
		var d net.Dialer
		return d.DialContext(ctx, network, address)
	}
	if n == nil {
		if block {
			return nil, errBlocked
		}
		var d net.Dialer
		return d.DialContext(ctx, network, address)
	}
	return n.DialContext(ctx, network, address)
}

func serve(ln net.Listener) {
	for {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		go handle(c)
	}
}

// handle answers one SOCKS5 CONNECT (RFC 1928), as the browser engine asks it.
func handle(c net.Conn) {
	defer c.Close()
	c.SetDeadline(time.Now().Add(30 * time.Second))
	r := bufio.NewReader(c)
	head := make([]byte, 2)
	if _, err := io.ReadFull(r, head); err != nil || head[0] != 5 {
		return
	}
	methods := make([]byte, head[1])
	if _, err := io.ReadFull(r, methods); err != nil {
		return
	}
	// No authentication; it listens on this computer only.
	c.Write([]byte{5, 0})
	req := make([]byte, 4)
	if _, err := io.ReadFull(r, req); err != nil || req[0] != 5 {
		return
	}
	reply := func(code byte) { c.Write([]byte{5, code, 0, 1, 0, 0, 0, 0, 0, 0}) }
	if req[1] != 1 {
		reply(7) // only CONNECT
		return
	}
	var host string
	switch req[3] {
	case 1:
		b := make([]byte, 4)
		if _, err := io.ReadFull(r, b); err != nil {
			return
		}
		host = net.IP(b).String()
	case 3:
		l, err := r.ReadByte()
		if err != nil {
			return
		}
		b := make([]byte, l)
		if _, err := io.ReadFull(r, b); err != nil {
			return
		}
		host = string(b)
	case 4:
		b := make([]byte, 16)
		if _, err := io.ReadFull(r, b); err != nil {
			return
		}
		host = net.IP(b).String()
	default:
		reply(8)
		return
	}
	p := make([]byte, 2)
	if _, err := io.ReadFull(r, p); err != nil {
		return
	}
	address := net.JoinHostPort(host, strconv.Itoa(int(binary.BigEndian.Uint16(p))))
	liveMu.Lock()
	started := epoch
	liveMu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	remote, err := dial(ctx, "tcp", address)
	cancel()
	if err != nil {
		if errors.Is(err, errBlocked) {
			reply(2) // not allowed
		} else {
			reply(5) // refused / unreachable
		}
		return
	}
	defer remote.Close()
	liveMu.Lock()
	if epoch != started {
		liveMu.Unlock()
		return
	}
	live[c] = struct{}{}
	liveMu.Unlock()
	defer func() {
		liveMu.Lock()
		delete(live, c)
		liveMu.Unlock()
	}()
	c.SetDeadline(time.Time{})
	reply(0)
	done := make(chan struct{}, 2)
	go func() {
		// Bytes the browser sent with its request are in the reader already.
		io.Copy(remote, r)
		if t, ok := remote.(interface{ CloseWrite() error }); ok {
			t.CloseWrite()
		}
		done <- struct{}{}
	}()
	go func() {
		io.Copy(c, remote)
		if t, ok := c.(*net.TCPConn); ok {
			t.CloseWrite()
		}
		done <- struct{}{}
	}()
	<-done
	<-done
}
