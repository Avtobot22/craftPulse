package github

import (
	"crypto/sha256"
	"sync"
)

// GitHub addresses PR details by repository and number, while targeted sync
// receives a global ID. Cache only the numeric address. Each fetch still reads
// the repository, PR and history with the current credential and validates IDs.
type pullNumbers struct {
	mu      sync.Mutex
	numbers map[pullNumberKey]int
}

type pullNumberKey struct {
	org, conn  [16]byte
	credential [32]byte
	repo, pull int64
}

func (s source) pullKey(repo, pullID int64) pullNumberKey {
	return pullNumberKey{s.org, s.conn, sha256.Sum256([]byte(s.token)), repo, pullID}
}

func (c *pullNumbers) lookup(k pullNumberKey) int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.numbers[k]
}

func (c *pullNumbers) remember(k pullNumberKey, number int) {
	const maxNumbers = 8192
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, present := c.numbers[k]; c.numbers == nil || !present && len(c.numbers) >= maxNumbers {
		c.numbers = make(map[pullNumberKey]int)
	}
	c.numbers[k] = number
}
