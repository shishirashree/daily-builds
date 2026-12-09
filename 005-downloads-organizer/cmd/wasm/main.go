//go:build js && wasm

// Command wasm exposes the organize planner to the browser demo as a global
// function, tidyPlan(files, options) → plan. It is the same Go package the
// CLI uses; only file access differs (the page reads files the user picks).
package main

import (
	"syscall/js"
	"time"

	"github.com/shishirashree/daily-builds/005-downloads-organizer/organize"
)

func main() {
	js.Global().Set("tidyPlan", js.FuncOf(plan))
	js.Global().Set("tidyReady", true)
	if cb := js.Global().Get("onTidyReady"); cb.Type() == js.TypeFunction {
		cb.Invoke()
	}
	select {}
}

// plan(files: {name, size, modified (ms epoch), hash?}[], options: {layout,
// tzOffsetMinutes, nowMs, minAgeMinutes, keepDuplicates}) → plan object, or
// {error} for bad input.
func plan(this js.Value, args []js.Value) (result any) {
	defer func() {
		if r := recover(); r != nil {
			result = map[string]any{"error": "bad input to tidyPlan"}
		}
	}()
	if len(args) < 1 || args[0].Type() != js.TypeObject {
		return map[string]any{"error": "tidyPlan needs an array of files"}
	}
	files := args[0]
	entries := make([]organize.Entry, files.Length())
	for i := range entries {
		f := files.Index(i)
		e := organize.Entry{Name: f.Get("name").String(), Size: int64(f.Get("size").Float())}
		e.ModTime = time.UnixMilli(int64(f.Get("modified").Float()))
		if h := f.Get("hash"); h.Type() == js.TypeString {
			e.Hash = h.String()
		}
		entries[i] = e
	}
	opt := organize.Options{Layout: organize.LayoutType, Location: time.UTC}
	if len(args) > 1 && args[1].Type() == js.TypeObject {
		o := args[1]
		if v := o.Get("layout"); v.Type() == js.TypeString {
			l, ok := organize.ParseLayout(v.String())
			if !ok {
				return map[string]any{"error": "unknown layout " + v.String()}
			}
			opt.Layout = l
		}
		if v := o.Get("tzOffsetMinutes"); v.Type() == js.TypeNumber {
			opt.Location = time.FixedZone("local", v.Int()*60)
		}
		if v := o.Get("nowMs"); v.Type() == js.TypeNumber {
			opt.Now = time.UnixMilli(int64(v.Float()))
		}
		if v := o.Get("minAgeMinutes"); v.Type() == js.TypeNumber {
			opt.MinAge = time.Duration(v.Float() * float64(time.Minute))
		}
		opt.KeepDuplicates = o.Get("keepDuplicates").Truthy()
	}

	p := organize.Build(entries, opt, nil)
	actions := make([]any, len(p.Actions))
	for i, a := range p.Actions {
		actions[i] = map[string]any{
			"kind": a.Kind, "from": a.From, "to": a.To, "category": a.Category,
			"size": float64(a.Size), "duplicateOf": a.DuplicateOf, "reason": a.Reason,
		}
	}
	byCat := map[string]any{}
	for k, v := range p.ByCategory {
		byCat[k] = v
	}
	return map[string]any{
		"actions": actions, "moves": p.Moves, "duplicates": p.Duplicates, "skipped": p.Skipped,
		"reclaimableBytes": float64(p.ReclaimableBytes), "byCategory": byCat,
		"reclaimable": organize.HumanBytes(p.ReclaimableBytes),
	}
}
