package oauth

// What kaja knows about particular authorization servers: the client it is
// identified as where the server issues one to nobody, and the grant to use
// where the redirect flow is one kaja cannot finish.
//
// A client id is a public name rather than a credential - a public client proves
// itself with PKCE - so one belongs in the source the way a redirect URI does.
// An entry exists only for a server kaja has had to learn something about, which
// a server that registers a client on demand is not: that one needs nothing here
// and is still a server kaja can sign in to knowing only its address. Nothing is
// registered here on demand, and no client ID metadata document is read.
var builtInServers = map[string]builtInServer{
	// An OAuth app rather than a GitHub app: GitHub's own MCP server declares the
	// classic scopes, which only an OAuth app can be granted.
	//
	// GitHub draws no line between a public client and a confidential one, so it
	// refuses the code exchange without a `client_secret` however the request was
	// proved - which is the whole of why the device grant is what kaja finishes a
	// sign-in with here.
	"https://github.com/login/oauth": {ClientID: "Ov23li6bDZlzKlA8sKTe", Device: true},
	// Linear registers no client on request. Its token endpoint takes a public
	// client proved by PKCE, so the redirect flow is the one that finishes - and
	// Linear has no device grant, so the redirect has to land on the machine the
	// person is at, which only an installed kaja is.
	"https://api.linear.app": {ClientID: "6e01eeda2527e0d6b2ee86adebc34d42", Installed: true},
}

type builtInServer struct {
	// ClientID is the client kaja ships for this server.
	ClientID string
	// Device says the server's token endpoint refuses a client with no secret, so
	// the device grant - which asks for none - is the one grant kaja can carry
	// through. It applies to the server rather than to the client, because a
	// client id of the person's own runs into the same refusal.
	Device bool
	// Installed says the client is shipped for an installed kaja alone. Its
	// registration names the loopback callback and nothing else, which a kaja
	// served to a browser somewhere else is not behind.
	Installed bool
}

// knownServer is what kaja knows about an issuer, or the zero value where it has
// never met one.
func knownServer(issuer string) builtInServer {
	for known, entry := range builtInServers {
		if sameIssuer(known, issuer) {
			return entry
		}
	}
	return builtInServer{}
}

// builtInClient is the client kaja ships for a server, where it ships one.
func builtInClient(issuer string, installed bool) *registration {
	known := knownServer(issuer)
	if known.ClientID == "" || (known.Installed && !installed) {
		return nil
	}
	return &registration{ClientID: known.ClientID}
}
