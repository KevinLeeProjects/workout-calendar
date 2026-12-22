import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  SafeAreaView,
  View,
  Text,
  TextInput,
  ScrollView,
  Pressable,
  StyleSheet,
  Modal,
  KeyboardAvoidingView,
  Platform,
  useColorScheme,
  useWindowDimensions,
  StatusBar,
  Alert,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";

const STORAGE_KEY = "bipo_workout_data_v1";

const MUSCLE_ORDER = ["Chest", "Back", "Legs", "Shoulders", "Arms", "Core", "Other"];
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const MONTHS_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const WEEKDAYS = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const DOW = ["S", "M", "T", "W", "T", "F", "S"];

// ---------- helpers ----------
let _n = 0;
function uid() { return "id_" + Date.now().toString(36) + (_n++) + Math.random().toString(36).slice(2, 6); }
function pad(n) { return String(n).padStart(2, "0"); }
function dateKey(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
function parseKey(k) { const p = k.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }
function todayKey() { return dateKey(new Date()); }

function seedExercises() {
  const seed = [
    ["Bench Press", "Chest"], ["Incline Dumbbell Press", "Chest"], ["Push Up", "Chest"], ["Chest Fly", "Chest"],
    ["Squat", "Legs"], ["Leg Press", "Legs"], ["Lunge", "Legs"], ["Leg Curl", "Legs"], ["Leg Extension", "Legs"], ["Calf Raise", "Legs"],
    ["Deadlift", "Back"], ["Pull Up", "Back"], ["Lat Pulldown", "Back"], ["Barbell Row", "Back"], ["Seated Cable Row", "Back"],
    ["Overhead Press", "Shoulders"], ["Lateral Raise", "Shoulders"], ["Face Pull", "Shoulders"],
    ["Bicep Curl", "Arms"], ["Hammer Curl", "Arms"], ["Tricep Pushdown", "Arms"], ["Tricep Extension", "Arms"],
    ["Plank", "Core"], ["Hanging Leg Raise", "Core"], ["Cable Crunch", "Core"],
  ];
  return seed.map((s, i) => ({ id: "seed_" + i, name: s[0], muscle: s[1], custom: false }));
}

function palette(dark) {
  return {
    bg: dark ? "#000000" : "#f2f2f7",
    elevated: dark ? "#1c1c1e" : "#ffffff",
    card: dark ? "#1c1c1e" : "#ffffff",
    card2: dark ? "#2c2c2e" : "#f2f2f7",
    text: dark ? "#ffffff" : "#1c1c1e",
    text2: dark ? "#9e9ea3" : "#6b6b70",
    text3: dark ? "#636366" : "#a1a1a6",
    border: dark ? "#2c2c2e" : "#e4e4ea",
    accent: dark ? "#8b7cff" : "#6c5ce7",
    accentSoft: dark ? "#241f3d" : "#efeafc",
    danger: "#ff3b30",
    success: "#34c759",
    inputBg: dark ? "#2c2c2e" : "#ececef",
  };
}

function groupByMuscle(list) {
  const groups = {};
  list.forEach((e) => { const m = e.muscle || "Other"; (groups[m] = groups[m] || []).push(e); });
  const order = MUSCLE_ORDER.filter((m) => groups[m]).concat(
    Object.keys(groups).filter((m) => MUSCLE_ORDER.indexOf(m) < 0)
  );
  order.forEach((m) => groups[m].sort((a, b) => a.name.localeCompare(b.name)));
  return { order, groups };
}

// Most recent session (strictly before `beforeKey`) that logged this exercise.
function findPrevSession(workouts, exerciseId, beforeKey) {
  const dates = Object.keys(workouts).filter((k) => k < beforeKey).sort().reverse();
  for (const k of dates) {
    const w = workouts[k];
    if (!w || !w.exercises) continue;
    const ex = w.exercises.find((e) => e.exerciseId === exerciseId);
    if (ex && ex.sets && ex.sets.length) return { key: k, sets: ex.sets };
  }
  return null;
}

function summarizeSets(sets) {
  return sets.map((s) => (s.weight || "–") + "×" + (s.reps || "–")).join("   ");
}

// ---------- PR / XP / Rank ----------
// XP scales with how much your estimated 1-rep max improved over your record.
const XP_GAIN_PER = 2;    // XP per +1 lb/kg of e1RM improvement
const XP_LOSS_PER = 1;    // XP lost per 1 below your record
const XP_GAIN_CAP = 40;   // max XP from a single session's PR
const XP_LOSS_CAP = 12;   // max XP lost in a single session
function xpForChange(d) {  // d = e1RM(best this session) - e1RM(record)
  if (d > 0) return Math.min(XP_GAIN_CAP, Math.max(1, Math.round(d * XP_GAIN_PER)));
  if (d < 0) return -Math.min(XP_LOSS_CAP, Math.round(-d * XP_LOSS_PER));
  return 0;
}

const RANKS = [
  { name: "Iron",        min: 0,    color: "#8a8f98" },
  { name: "Bronze",      min: 100,  color: "#cd7f32" },
  { name: "Silver",      min: 250,  color: "#aeb4bd" },
  { name: "Gold",        min: 500,  color: "#e3b341" },
  { name: "Platinum",    min: 850,  color: "#3fc7c7" },
  { name: "Diamond",     min: 1300, color: "#4aa3ff" },
  { name: "Master",      min: 1900, color: "#b06cff" },
  { name: "Grandmaster", min: 2700, color: "#ff5a5f" },
];

// A set only counts once both weight and reps are filled in with positive numbers.
// `e` is the estimated 1-rep max (Epley) — one number combining weight and reps.
function setScore(s) {
  const w = parseFloat(s.weight);
  const r = parseFloat(s.reps);
  if (!(w > 0) || !(r > 0)) return null;
  return { w, r, e: Math.round(w * (1 + r / 30) * 10) / 10 };
}
// >0 if a is a stronger set than b, <0 if weaker, 0 if equal (by estimated 1-rep max).
function cmpScore(a, b) {
  if (a.e !== b.e) return a.e > b.e ? 1 : -1;
  return 0;
}
// Best set for an exercise across all days strictly before `beforeKey` (null if none).
function bestBefore(workouts, exId, beforeKey) {
  let best = null;
  for (const k of Object.keys(workouts)) {
    if (!(k < beforeKey)) continue;
    const w = workouts[k];
    if (!w || !w.exercises) continue;
    for (const ex of w.exercises) {
      if (ex.exerciseId !== exId) continue;
      for (const s of ex.sets) { const sc = setScore(s); if (sc && (!best || cmpScore(sc, best) > 0)) best = sc; }
    }
  }
  return best;
}
// Best set per exercise for a single day (combines multiple cards of the same exercise).
function dayBests(workout) {
  const bests = {};
  if (!workout || !workout.exercises) return bests;
  for (const ex of workout.exercises) {
    for (const s of ex.sets) {
      const sc = setScore(s);
      if (!sc) continue;
      if (!bests[ex.exerciseId] || cmpScore(sc, bests[ex.exerciseId]) > 0) bests[ex.exerciseId] = sc;
    }
  }
  return bests;
}
// Net XP change for one day's session (matches the global model's contribution).
function sessionXpDelta(workouts, dayKey) {
  const bests = dayBests(workouts[dayKey]);
  let delta = 0;
  for (const exId in bests) {
    const base = bestBefore(workouts, exId, dayKey);
    if (!base) continue; // first time doing it = baseline, no change
    delta += xpForChange(bests[exId].e - base.e);
  }
  return delta;
}
// Total XP derived from full history: replay every exercise chronologically.
function computeXp(workouts) {
  const byEx = {};
  const dayKeys = Object.keys(workouts).sort();
  for (const key of dayKeys) {
    const bests = dayBests(workouts[key]);
    for (const exId in bests) (byEx[exId] = byEx[exId] || []).push(bests[exId]);
  }
  let xp = 0;
  for (const exId in byEx) {
    let pr = null;
    for (const best of byEx[exId]) {
      if (pr === null) { pr = best; continue; }
      const d = best.e - pr.e;
      xp += xpForChange(d);
      if (d > 0) pr = best; // record only moves up
    }
  }
  return Math.max(0, xp);
}
function computeRank(workouts) {
  const xp = computeXp(workouts);
  let idx = 0;
  for (let i = 0; i < RANKS.length; i++) if (xp >= RANKS[i].min) idx = i;
  const rank = RANKS[idx];
  const next = RANKS[idx + 1] || null;
  const into = xp - rank.min;
  const span = next ? next.min - rank.min : 1;
  return { xp, rank, next, into, span, progress: next ? Math.max(0, Math.min(1, into / span)) : 1 };
}

export default function App() {
  const scheme = useColorScheme();
  const dark = scheme === "dark";
  const c = useMemo(() => palette(dark), [dark]);

  const [data, setData] = useState({ exercises: seedExercises(), workouts: {} });
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState("exercises");
  const [dayKey, setDayKey] = useState(null);

  // load once
  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.exercises) setData(parsed);
        }
      } catch (e) {}
      setLoaded(true);
    })();
  }, []);

  // auto-save on every change
  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(data)).catch(() => {});
  }, [data, loaded]);

  const isWorkedOut = useCallback(
    (key) => { const w = data.workouts[key]; return !!(w && w.exercises && w.exercises.length); },
    [data.workouts]
  );

  const rankInfo = useMemo(() => computeRank(data.workouts), [data.workouts]);

  // ---------- data mutations ----------
  const addExercise = (name, muscle) => {
    setData((p) => ({ ...p, exercises: [...p.exercises, { id: uid(), name, muscle, custom: true }] }));
  };
  const deleteExercise = (id) => {
    setData((p) => ({ ...p, exercises: p.exercises.filter((e) => e.id !== id) }));
  };
  const cloneWorkouts = (p, key) => {
    const workouts = { ...p.workouts };
    const src = workouts[key];
    workouts[key] = {
      exercises: src ? src.exercises.map((e) => ({ ...e, sets: e.sets.map((s) => ({ ...s })) })) : [],
    };
    return workouts;
  };
  const addExerciseToDay = (key, ex) => {
    setData((p) => {
      // Pre-fill from the most recent previous session of this exercise.
      const prev = findPrevSession(p.workouts, ex.id, key);
      const sets = prev
        ? prev.sets.map((s) => ({ sid: uid(), weight: s.weight, reps: s.reps }))
        : [{ sid: uid(), weight: "", reps: "" }];
      const workouts = cloneWorkouts(p, key);
      workouts[key].exercises.push({ iid: uid(), exerciseId: ex.id, name: ex.name, sets, notes: "" });
      return { ...p, workouts };
    });
  };
  const removeExerciseFromDay = (key, iid) => {
    setData((p) => {
      const workouts = cloneWorkouts(p, key);
      workouts[key].exercises = workouts[key].exercises.filter((e) => e.iid !== iid);
      if (!workouts[key].exercises.length) delete workouts[key];
      return { ...p, workouts };
    });
  };
  const addSet = (key, iid) => {
    setData((p) => {
      const workouts = cloneWorkouts(p, key);
      const ex = workouts[key].exercises.find((e) => e.iid === iid);
      const last = ex.sets[ex.sets.length - 1] || {};
      ex.sets.push({ sid: uid(), weight: last.weight || "", reps: "" });
      return { ...p, workouts };
    });
  };
  const deleteSet = (key, iid, sid) => {
    setData((p) => {
      const workouts = cloneWorkouts(p, key);
      const ex = workouts[key].exercises.find((e) => e.iid === iid);
      ex.sets = ex.sets.filter((s) => s.sid !== sid);
      if (!ex.sets.length) ex.sets.push({ sid: uid(), weight: "", reps: "" });
      return { ...p, workouts };
    });
  };
  const setSetField = (key, iid, sid, field, value) => {
    setData((p) => {
      const workouts = cloneWorkouts(p, key);
      const ex = workouts[key].exercises.find((e) => e.iid === iid);
      const st = ex.sets.find((s) => s.sid === sid);
      st[field] = value;
      return { ...p, workouts };
    });
  };
  const setNotes = (key, iid, value) => {
    setData((p) => {
      const workouts = cloneWorkouts(p, key);
      const ex = workouts[key].exercises.find((e) => e.iid === iid);
      ex.notes = value;
      return { ...p, workouts };
    });
  };
  const cleanupEmptyDay = (key) => {
    setData((p) => {
      if (p.workouts[key] && !p.workouts[key].exercises.length) {
        const workouts = { ...p.workouts };
        delete workouts[key];
        return { ...p, workouts };
      }
      return p;
    });
  };

  const openDay = (key) => setDayKey(key);
  const closeDay = () => { if (dayKey) cleanupEmptyDay(dayKey); setDayKey(null); };

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: c.bg }]}>
      <StatusBar barStyle={dark ? "light-content" : "dark-content"} />

      {tab === "exercises" ? (
        <ExercisesScreen c={c} data={data} onAdd={addExercise} onDelete={deleteExercise} />
      ) : (
        <CalendarScreen c={c} data={data} isWorkedOut={isWorkedOut} onOpenDay={openDay} rankInfo={rankInfo} />
      )}

      {/* Tab bar */}
      <View style={[styles.tabbar, { backgroundColor: c.elevated, borderTopColor: c.border }]}>
        <TabButton c={c} label="Exercises" icon="barbell" active={tab === "exercises"} onPress={() => setTab("exercises")} />
        <TabButton c={c} label="Calendar" icon="calendar" active={tab === "calendar"} onPress={() => setTab("calendar")} />
      </View>

      {/* Day detail overlay */}
      {dayKey !== null && (
        <DayScreen
          c={c}
          dayKey={dayKey}
          workout={data.workouts[dayKey]}
          exercises={data.exercises}
          getLastSession={(exId) => findPrevSession(data.workouts, exId, dayKey)}
          prBaseline={(exId) => bestBefore(data.workouts, exId, dayKey)}
          sessionDelta={sessionXpDelta(data.workouts, dayKey)}
          onBack={closeDay}
          onAddExercise={addExerciseToDay}
          onRemoveExercise={removeExerciseFromDay}
          onAddSet={addSet}
          onDeleteSet={deleteSet}
          onSetField={setSetField}
          onNotes={setNotes}
        />
      )}
    </SafeAreaView>
  );
}

// ---------- Tab button ----------
function TabButton({ c, label, icon, active, onPress }) {
  const color = active ? c.accent : c.text3;
  return (
    <Pressable style={styles.tab} onPress={onPress}>
      <Ionicons name={active ? icon : icon + "-outline"} size={26} color={color} />
      <Text style={[styles.tabLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

// ================= EXERCISES =================
function ExercisesScreen({ c, data, onAdd, onDelete }) {
  const [search, setSearch] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [addName, setAddName] = useState("");

  const q = search.trim().toLowerCase();
  const filtered = data.exercises.filter((e) => !q || e.name.toLowerCase().indexOf(q) >= 0);
  const { order, groups } = groupByMuscle(filtered);

  const openAdd = (name) => { setAddName(name); setShowAdd(true); };
  const typed = search.trim();

  return (
    <View style={styles.flex}>
      <View style={[styles.header, { borderBottomColor: c.border }]}>
        <View style={styles.headerRow}>
          <View>
            <Text style={[styles.h1, { color: c.text }]}>Exercises</Text>
            <Text style={[styles.sub, { color: c.text2 }]}>{data.exercises.length} exercises</Text>
          </View>
          <Pressable style={[styles.iconBtn, { backgroundColor: c.card2 }]} onPress={() => openAdd("")}>
            <Ionicons name="add" size={24} color={c.accent} />
          </Pressable>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <TextInput
          style={[styles.search, { backgroundColor: c.inputBg, color: c.text }]}
          placeholder="Search exercises"
          placeholderTextColor={c.text3}
          value={search}
          onChangeText={setSearch}
        />
        {filtered.length === 0 ? (
          <View style={{ paddingTop: 32, alignItems: "center" }}>
            <Text style={{ fontSize: 44, marginBottom: 8 }}>🔎</Text>
            <Text style={{ color: c.text, fontWeight: "700", fontSize: 17 }}>Not on the list?</Text>
            <Text style={{ color: c.text2, fontSize: 14, marginTop: 4, marginBottom: 18, textAlign: "center" }}>
              Add it as your own custom exercise.
            </Text>
            <Pressable style={[styles.btn, { backgroundColor: c.accent, paddingHorizontal: 22 }]} onPress={() => openAdd(typed)}>
              <Ionicons name="add" size={20} color="#fff" />
              <Text style={styles.btnText}>{typed ? 'Add "' + typed + '"' : "Add Exercise"}</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {order.map((m) => (
              <View key={m}>
                <Text style={[styles.sectionTitle, { color: c.text2 }]}>{m.toUpperCase()}</Text>
                <View style={[styles.card, { backgroundColor: c.card }]}>
                  {groups[m].map((e, i) => (
                    <View key={e.id} style={[styles.listRow, i > 0 && { borderTopColor: c.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
                      <Text style={[styles.rowName, { color: c.text }]}>{e.name}</Text>
                      {e.custom ? (
                        <Pressable onPress={() => onDelete(e.id)} hitSlop={8}>
                          <Text style={{ color: c.danger, fontWeight: "600" }}>Delete</Text>
                        </Pressable>
                      ) : (
                        <Text style={{ color: c.text3, fontSize: 12 }}>{m}</Text>
                      )}
                    </View>
                  ))}
                </View>
              </View>
            ))}
            <Pressable style={[styles.btnGhost, { backgroundColor: c.card2, marginTop: 22, flexDirection: "row", justifyContent: "center", gap: 6 }]} onPress={() => openAdd(typed)}>
              <Ionicons name="add" size={18} color={c.accent} />
              <Text style={{ color: c.accent, fontWeight: "600" }}>Add Custom Exercise</Text>
            </Pressable>
          </>
        )}
      </ScrollView>

      <AddExerciseModal c={c} visible={showAdd} initialName={addName} onClose={() => setShowAdd(false)} onAdd={onAdd} />
    </View>
  );
}

function AddExerciseModal({ c, visible, initialName, onClose, onAdd }) {
  const [name, setName] = useState("");
  const [muscle, setMuscle] = useState("Chest");
  useEffect(() => { if (visible) { setName(initialName || ""); setMuscle("Chest"); } }, [visible, initialName]);
  const submit = () => {
    const n = name.trim();
    if (!n) return;
    onAdd(n, muscle);
    setName(""); setMuscle("Chest"); onClose();
  };
  const canAdd = name.trim().length > 0;
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={[styles.flex, { backgroundColor: c.bg }]}>
        <View style={[styles.sheetHead, { borderBottomColor: c.border }]}>
          <Pressable onPress={onClose} hitSlop={10}><Text style={{ color: c.accent, fontSize: 16 }}>Cancel</Text></Pressable>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: "700" }}>New Exercise</Text>
          <Pressable onPress={submit} disabled={!canAdd} hitSlop={10}>
            <Text style={{ color: canAdd ? c.accent : c.text3, fontSize: 16, fontWeight: "700" }}>Add</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.sheetForm} keyboardShouldPersistTaps="handled">
          <View>
            <Text style={[styles.fieldLabel, { color: c.text2 }]}>Name</Text>
            <TextInput
              style={[styles.fieldInput, { backgroundColor: c.inputBg, color: c.text }]}
              placeholder="e.g. Cable Fly" placeholderTextColor={c.text3}
              value={name} onChangeText={setName} autoFocus returnKeyType="done" onSubmitEditing={submit}
            />
          </View>
          <View>
            <Text style={[styles.fieldLabel, { color: c.text2 }]}>Muscle group</Text>
            <View style={styles.chips}>
              {MUSCLE_ORDER.map((m) => {
                const on = m === muscle;
                return (
                  <Pressable key={m} onPress={() => setMuscle(m)}
                    style={[styles.chip, { backgroundColor: on ? c.accent : c.card2 }]}>
                    <Text style={{ color: on ? "#fff" : c.text, fontWeight: "600", fontSize: 14 }}>{m}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <Pressable style={[styles.btn, { backgroundColor: canAdd ? c.accent : c.card2 }]} onPress={submit} disabled={!canAdd}>
            <Text style={[styles.btnText, { color: canAdd ? "#fff" : c.text3 }]}>Add Exercise</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

// ================= CALENDAR =================
function CalendarScreen({ c, data, isWorkedOut, onOpenDay, rankInfo }) {
  const { width } = useWindowDimensions();
  const [view, setView] = useState(() => { const d = new Date(); d.setDate(1); return d; });
  const [showRanks, setShowRanks] = useState(false);

  const year = view.getFullYear();
  const month = view.getMonth();
  const first = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const tKey = todayKey();

  const workedKeys = Object.keys(data.workouts).filter(isWorkedOut);
  const total = workedKeys.length;
  const monthCount = workedKeys.filter((k) => { const d = parseKey(k); return d.getMonth() === month && d.getFullYear() === year; }).length;
  let streak = 0;
  { const cur = new Date(); cur.setHours(0, 0, 0, 0);
    if (!isWorkedOut(dateKey(cur))) cur.setDate(cur.getDate() - 1);
    while (isWorkedOut(dateKey(cur))) { streak++; cur.setDate(cur.getDate() - 1); } }

  // screen body padding (16×2) + card padding (16×2) + 7 cells × 4px margin (2 each side) = 92.
  // Floor so 7 columns always fit on one row (otherwise Saturday wraps and looks skipped).
  const cell = Math.floor((width - 32 - 32 - 28) / 7);

  const cells = [];
  for (let i = 0; i < first; i++) cells.push(<View key={"e" + i} style={{ width: cell, height: cell, margin: 2 }} />);
  for (let d = 1; d <= daysInMonth; d++) {
    const key = dateKey(new Date(year, month, d));
    const worked = isWorkedOut(key);
    const isToday = key === tKey;
    cells.push(
      <Pressable key={key} onPress={() => onOpenDay(key)}
        style={[styles.calCell, {
          width: cell, height: cell, margin: 2, borderRadius: 12,
          backgroundColor: worked ? c.accent : c.card2,
          borderWidth: isToday ? 2 : 0, borderColor: c.accent,
        }]}>
        <Text style={{ color: worked ? "#fff" : c.text, fontWeight: "500", fontSize: 15 }}>{d}</Text>
        {worked && <View style={styles.calDot} />}
      </Pressable>
    );
  }

  return (
    <View style={styles.flex}>
      <View style={[styles.header, { borderBottomColor: c.border }]}>
        <Text style={[styles.h1, { color: c.text }]}>Calendar</Text>
        <Text style={[styles.sub, { color: c.text2 }]}>
          {total ? total + " workout day" + (total > 1 ? "s" : "") + " logged" : "No workouts yet — let's go!"}
        </Text>
      </View>

      <ScrollView contentContainerStyle={styles.body}>
        <RankCard c={c} info={rankInfo} onPress={() => setShowRanks(true)} />
        <Pressable style={[styles.btn, { backgroundColor: c.accent, marginBottom: 16 }]} onPress={() => onOpenDay(tKey)}>
          <Ionicons name="add" size={20} color="#fff" />
          <Text style={styles.btnText}>Workout Today</Text>
        </Pressable>

        <View style={styles.statRow}>
          <Stat c={c} num={total} label="Total days" />
          <Stat c={c} num={monthCount} label="This month" />
          <Stat c={c} num={streak} label="Day streak" />
        </View>

        <View style={[styles.card, { backgroundColor: c.card, padding: 16, marginTop: 6 }]}>
          <View style={styles.calNav}>
            <Pressable style={[styles.iconBtn, { backgroundColor: c.card2 }]}
              onPress={() => setView(new Date(year, month - 1, 1))}>
              <Ionicons name="chevron-back" size={20} color={c.accent} />
            </Pressable>
            <Text style={[styles.month, { color: c.text }]}>{MONTHS[month]} {year}</Text>
            <Pressable style={[styles.iconBtn, { backgroundColor: c.card2 }]}
              onPress={() => setView(new Date(year, month + 1, 1))}>
              <Ionicons name="chevron-forward" size={20} color={c.accent} />
            </Pressable>
          </View>
          <View style={styles.calRow}>
            {DOW.map((d, i) => (
              <View key={i} style={{ width: cell, margin: 2, alignItems: "center" }}>
                <Text style={{ color: c.text3, fontWeight: "700", fontSize: 11 }}>{d}</Text>
              </View>
            ))}
          </View>
          <View style={styles.calGrid}>{cells}</View>
        </View>

        <View style={styles.legend}>
          <View style={styles.legendItem}>
            <View style={[styles.swatch, { backgroundColor: c.accent }]} />
            <Text style={{ color: c.text2, fontSize: 13 }}>Worked out</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.swatch, { borderWidth: 2, borderColor: c.accent }]} />
            <Text style={{ color: c.text2, fontSize: 13 }}>Today</Text>
          </View>
        </View>
      </ScrollView>

      <RanksModal c={c} visible={showRanks} info={rankInfo} onClose={() => setShowRanks(false)} />
    </View>
  );
}

function RankCard({ c, info, onPress }) {
  const { rank, next, into, span, progress, xp } = info;
  return (
    <Pressable style={[styles.card, { backgroundColor: c.card, padding: 18, marginBottom: 16 }]} onPress={onPress}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={[styles.rankMedal, { backgroundColor: rank.color }]}>
            <Ionicons name="barbell" size={20} color="#fff" />
          </View>
          <View>
            <Text style={{ color: c.text3, fontSize: 11, fontWeight: "700", letterSpacing: 0.6 }}>RANK</Text>
            <Text style={{ color: rank.color, fontSize: 22, fontWeight: "800" }}>{rank.name}</Text>
          </View>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={{ color: c.text, fontSize: 20, fontWeight: "800" }}>{xp}</Text>
          <Text style={{ color: c.text3, fontSize: 11, fontWeight: "600" }}>TOTAL XP</Text>
        </View>
      </View>
      <View style={[styles.rankTrack, { backgroundColor: c.card2 }]}>
        <View style={{ width: (progress * 100) + "%", height: "100%", backgroundColor: rank.color, borderRadius: 5 }} />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 6 }}>
        <Text style={{ color: c.text2, fontSize: 12 }}>
          {next ? into + " / " + span + " XP to " + next.name : "Max rank reached — you're a Grandmaster 💪"}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Text style={{ color: c.accent, fontSize: 12, fontWeight: "600" }}>All ranks</Text>
          <Ionicons name="chevron-forward" size={14} color={c.accent} />
        </View>
      </View>
    </Pressable>
  );
}

function RanksModal({ c, visible, info, onClose }) {
  const { xp, rank } = info;
  return (
    <Sheet c={c} visible={visible} title="Ranks" onClose={onClose}>
      <View style={{ paddingHorizontal: 18, paddingTop: 4, paddingBottom: 10 }}>
        <Text style={{ color: c.text2, fontSize: 13 }}>
          You have <Text style={{ color: c.text, fontWeight: "800" }}>{xp} XP</Text> — currently{" "}
          <Text style={{ color: rank.color, fontWeight: "800" }}>{rank.name}</Text>.
        </Text>
      </View>
      <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 20 }}>
        {RANKS.map((r, i) => {
          const achieved = xp >= r.min;
          const isCurrent = r.name === rank.name;
          const toGo = r.min - xp;
          return (
            <View key={r.name}
              style={[styles.rankRow, {
                backgroundColor: isCurrent ? r.color + "22" : c.card,
                borderColor: isCurrent ? r.color : "transparent",
              }]}>
              <View style={[styles.rankDot, { backgroundColor: r.color, opacity: achieved ? 1 : 0.35 }]}>
                <Text style={{ color: "#fff", fontWeight: "800", fontSize: 13 }}>{i + 1}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: achieved ? c.text : c.text2, fontSize: 16, fontWeight: "700" }}>{r.name}</Text>
                <Text style={{ color: c.text3, fontSize: 12 }}>{r.min} XP</Text>
              </View>
              {isCurrent ? (
                <View style={[styles.rankTag, { backgroundColor: r.color }]}>
                  <Text style={{ color: "#fff", fontWeight: "800", fontSize: 11 }}>YOU</Text>
                </View>
              ) : achieved ? (
                <Ionicons name="checkmark-circle" size={22} color={c.success} />
              ) : (
                <Text style={{ color: c.text3, fontSize: 12, fontWeight: "600" }}>{toGo} XP to go</Text>
              )}
            </View>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}

function Stat({ c, num, label }) {
  return (
    <View style={[styles.stat, { backgroundColor: c.card }]}>
      <Text style={[styles.statNum, { color: c.accent }]}>{num}</Text>
      <Text style={{ color: c.text2, fontSize: 12, marginTop: 2 }}>{label}</Text>
    </View>
  );
}

// ================= DAY DETAIL =================
function DayScreen({ c, dayKey, workout, exercises, getLastSession, prBaseline, sessionDelta, onBack, onAddExercise, onRemoveExercise, onAddSet, onDeleteSet, onSetField, onNotes }) {
  const [showPicker, setShowPicker] = useState(false);
  const d = parseKey(dayKey);
  const isToday = dayKey === todayKey();
  const title = isToday ? "Today" : WEEKDAYS[d.getDay()];
  const subtitle = MONTHS_SHORT[d.getMonth()] + " " + d.getDate() + ", " + d.getFullYear();
  const items = (workout && workout.exercises) || [];

  // Which sets set a new record the moment they were performed (green PR mark).
  const prFlags = useMemo(() => {
    const flags = {};
    const running = {}; // exId -> best score so far (seeded from history before today)
    for (const ex of items) {
      for (const s of ex.sets) {
        const sc = setScore(s);
        if (!sc) { flags[s.sid] = false; continue; }
        if (!(ex.exerciseId in running)) running[ex.exerciseId] = prBaseline(ex.exerciseId);
        const base = running[ex.exerciseId];
        if (base && cmpScore(sc, base) > 0) { flags[s.sid] = true; running[ex.exerciseId] = sc; }
        else { flags[s.sid] = false; if (!base) running[ex.exerciseId] = sc; }
      }
    }
    return flags;
  }, [items, prBaseline]);

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
      <SafeAreaView style={styles.flex}>
        <View style={[styles.header, { borderBottomColor: c.border }]}>
          <View style={styles.headerRow}>
            <Pressable style={styles.backBtn} onPress={onBack}>
              <Ionicons name="chevron-back" size={24} color={c.accent} />
              <Text style={{ color: c.accent, fontSize: 17 }}>Calendar</Text>
            </Pressable>
            <Pressable onPress={() => setShowPicker(true)}>
              <Text style={{ color: c.accent, fontSize: 17, fontWeight: "600" }}>Add</Text>
            </Pressable>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", marginTop: 6, gap: 10 }}>
            <Text style={[styles.h1, { color: c.text, fontSize: 26 }]}>{title}</Text>
            {sessionDelta !== 0 && (
              <View style={[styles.xpPill, { backgroundColor: sessionDelta > 0 ? c.success : c.danger }]}>
                <Text style={styles.xpPillText}>{sessionDelta > 0 ? "+" : ""}{sessionDelta} XP</Text>
              </View>
            )}
          </View>
          <Text style={[styles.sub, { color: c.text2 }]}>{subtitle}</Text>
        </View>

        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={8}>
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
            {items.length === 0 ? (
              <>
                <Empty c={c} icon="🏋️" title="No exercises yet" desc="Add an exercise to start logging sets." />
                <Pressable style={[styles.btn, { backgroundColor: c.accent }]} onPress={() => setShowPicker(true)}>
                  <Text style={styles.btnText}>+ Add Exercise</Text>
                </Pressable>
              </>
            ) : (
              <>
                {items.map((ex) => {
                  const prev = getLastSession(ex.exerciseId);
                  const prevDate = prev ? parseKey(prev.key) : null;
                  return (
                  <View key={ex.iid} style={[styles.card, { backgroundColor: c.card, marginBottom: 14 }]}>
                    <View style={[styles.exHead, { borderBottomColor: c.border }]}>
                      <View style={styles.flex1}>
                        <Text style={[styles.exTitle, { color: c.text }]}>{ex.name}</Text>
                        {prev && (
                          <Text style={{ color: c.text3, fontSize: 12, marginTop: 3 }}>
                            Last · {MONTHS_SHORT[prevDate.getMonth()]} {prevDate.getDate()}:  {summarizeSets(prev.sets)}
                          </Text>
                        )}
                      </View>
                      <Pressable onPress={() => onRemoveExercise(dayKey, ex.iid)} hitSlop={8}>
                        <Text style={{ color: c.danger, fontWeight: "600" }}>Remove</Text>
                      </Pressable>
                    </View>

                    <View style={[styles.setRow, { borderBottomColor: c.border, paddingBottom: 6 }]}>
                      <Text style={[styles.setHeadCell, { width: 34, color: c.text3 }]}>SET</Text>
                      <Text style={[styles.setHeadCell, styles.flex1, { color: c.text3 }]}>WEIGHT</Text>
                      <Text style={[styles.setHeadCell, styles.flex1, { color: c.text3 }]}>REPS</Text>
                      <View style={{ width: 30 }} />
                    </View>

                    {ex.sets.map((st, si) => {
                      const isPR = prFlags[st.sid];
                      return (
                      <View key={st.sid} style={[styles.setRow, { borderBottomColor: c.border },
                        isPR && { backgroundColor: c.success + "1f" }]}>
                        <View style={[styles.setIdx, { backgroundColor: isPR ? c.success : c.accentSoft }]}>
                          <Text style={{ color: isPR ? "#fff" : c.accent, fontWeight: "700", fontSize: 14 }}>{si + 1}</Text>
                        </View>
                        <TextInput
                          style={[styles.cellInput, styles.flex1, { backgroundColor: c.inputBg, color: c.text }]}
                          placeholder="lb/kg" placeholderTextColor={c.text3} keyboardType="numeric"
                          value={st.weight}
                          onChangeText={(v) => onSetField(dayKey, ex.iid, st.sid, "weight", v)}
                        />
                        <TextInput
                          style={[styles.cellInput, styles.flex1, { backgroundColor: c.inputBg, color: c.text }]}
                          placeholder="reps" placeholderTextColor={c.text3} keyboardType="numeric"
                          value={st.reps}
                          onChangeText={(v) => onSetField(dayKey, ex.iid, st.sid, "reps", v)}
                        />
                        {isPR && (
                          <View style={[styles.prPill, { backgroundColor: c.success }]}>
                            <Ionicons name="trophy" size={11} color="#fff" />
                            <Text style={styles.prPillText}>PR</Text>
                          </View>
                        )}
                        <Pressable style={styles.setDel} onPress={() => onDeleteSet(dayKey, ex.iid, st.sid)}>
                          <Ionicons name="close" size={18} color={c.text3} />
                        </Pressable>
                      </View>
                      );
                    })}

                    <TextInput
                      style={[styles.notesInput, { backgroundColor: c.inputBg, color: c.text }]}
                      placeholder="Notes (optional)" placeholderTextColor={c.text3} multiline
                      value={ex.notes}
                      onChangeText={(v) => onNotes(dayKey, ex.iid, v)}
                    />

                    <View style={{ padding: 12 }}>
                      <Pressable style={[styles.btnSecondary, { backgroundColor: c.accentSoft }]} onPress={() => onAddSet(dayKey, ex.iid)}>
                        <Text style={{ color: c.accent, fontWeight: "600" }}>+ Add Set</Text>
                      </Pressable>
                    </View>
                  </View>
                  );
                })}
                <Pressable style={[styles.btnGhost, { backgroundColor: c.card2 }]} onPress={() => setShowPicker(true)}>
                  <Text style={{ color: c.text, fontWeight: "600" }}>+ Add Exercise</Text>
                </Pressable>
              </>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>

      <ExercisePickerModal
        c={c} visible={showPicker} exercises={exercises}
        onClose={() => setShowPicker(false)}
        onPick={(ex) => { onAddExercise(dayKey, ex); setShowPicker(false); }}
      />
    </View>
  );
}

function ExercisePickerModal({ c, visible, exercises, onClose, onPick }) {
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const filtered = exercises.filter((e) => !q || e.name.toLowerCase().indexOf(q) >= 0);
  const { order, groups } = groupByMuscle(filtered);
  return (
    <Sheet c={c} visible={visible} title="Add Exercise" onClose={() => { setSearch(""); onClose(); }}>
      <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
        <TextInput
          style={[styles.search, { backgroundColor: c.inputBg, color: c.text }]}
          placeholder="Search exercises" placeholderTextColor={c.text3}
          value={search} onChangeText={setSearch}
        />
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 460 }}>
        {filtered.length === 0 ? (
          <Empty c={c} icon="🔎" title="No matches" desc="" />
        ) : (
          order.map((m) => (
            <View key={m}>
              <Text style={[styles.sectionTitle, { color: c.text2, marginHorizontal: 16 }]}>{m.toUpperCase()}</Text>
              <View style={[styles.card, { backgroundColor: c.card, marginHorizontal: 16 }]}>
                {groups[m].map((e, i) => (
                  <Pressable key={e.id} onPress={() => { setSearch(""); onPick(e); }}
                    style={[styles.listRow, i > 0 && { borderTopColor: c.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
                    <Text style={[styles.rowName, { color: c.text }]}>{e.name}</Text>
                    <Ionicons name="add" size={22} color={c.accent} />
                  </Pressable>
                ))}
              </View>
            </View>
          ))
        )}
        <View style={{ height: 24 }} />
      </ScrollView>
    </Sheet>
  );
}

// ---------- Reusable Sheet (bottom modal) ----------
function Sheet({ c, visible, title, onClose, children }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { backgroundColor: c.elevated }]}>
        <View style={[styles.grip, { backgroundColor: c.text3 }]} />
        <View style={[styles.sheetHead, { borderBottomColor: c.border }]}>
          <Pressable onPress={onClose}><Text style={{ color: c.accent, fontSize: 16 }}>Cancel</Text></Pressable>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: "700" }}>{title}</Text>
          <View style={{ width: 50 }} />
        </View>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
          {children}
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

function Empty({ c, icon, title, desc }) {
  return (
    <View style={styles.empty}>
      <Text style={{ fontSize: 44, marginBottom: 8 }}>{icon}</Text>
      <Text style={{ color: c.text, fontWeight: "700", fontSize: 17 }}>{title}</Text>
      {!!desc && <Text style={{ color: c.text2, fontSize: 14, marginTop: 4, textAlign: "center" }}>{desc}</Text>}
    </View>
  );
}

// ================= styles =================
const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  flex1: { flex: 1 },
  header: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  h1: { fontSize: 32, fontWeight: "800", letterSpacing: -0.5 },
  sub: { fontSize: 14, marginTop: 2 },
  body: { padding: 16, paddingBottom: 40 },
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },

  tabbar: { flexDirection: "row", borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, paddingBottom: 6 },
  tab: { flex: 1, alignItems: "center", gap: 2 },
  tabLabel: { fontSize: 10, fontWeight: "600" },

  search: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, marginBottom: 8 },
  sectionTitle: { fontSize: 13, fontWeight: "700", letterSpacing: 0.6, marginTop: 20, marginBottom: 8, marginLeft: 6 },
  card: { borderRadius: 16, overflow: "hidden" },
  listRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 14 },
  rowName: { flex: 1, fontSize: 16, fontWeight: "500" },

  empty: { alignItems: "center", paddingVertical: 40, paddingHorizontal: 24 },

  btn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 14, paddingVertical: 14 },
  btnText: { color: "#fff", fontWeight: "600", fontSize: 16 },
  btnSecondary: { borderRadius: 11, paddingVertical: 10, alignItems: "center" },
  btnGhost: { borderRadius: 14, paddingVertical: 14, alignItems: "center", marginTop: 4 },

  statRow: { flexDirection: "row", gap: 10 },
  stat: { flex: 1, borderRadius: 16, paddingVertical: 14, alignItems: "center" },
  statNum: { fontSize: 26, fontWeight: "800" },

  rankMedal: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  rankTrack: { height: 10, borderRadius: 5, overflow: "hidden", marginTop: 14 },
  rankRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 14, borderWidth: 1.5, marginBottom: 8 },
  rankDot: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  rankTag: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
  xpPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
  xpPillText: { color: "#fff", fontWeight: "800", fontSize: 13 },
  prPill: { flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 7, paddingVertical: 4, borderRadius: 20 },
  prPillText: { color: "#fff", fontWeight: "800", fontSize: 10, letterSpacing: 0.3 },

  calNav: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  month: { fontSize: 20, fontWeight: "700" },
  calRow: { flexDirection: "row", justifyContent: "flex-start" },
  calGrid: { flexDirection: "row", flexWrap: "wrap", marginTop: 4 },
  calCell: { alignItems: "center", justifyContent: "center" },
  calDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: "#fff", position: "absolute", bottom: 6 },

  legend: { flexDirection: "row", gap: 20, justifyContent: "center", marginTop: 18 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  swatch: { width: 14, height: 14, borderRadius: 5 },

  backBtn: { flexDirection: "row", alignItems: "center" },
  exHead: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  exTitle: { fontWeight: "700", fontSize: 17 },
  setRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 8, gap: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  setHeadCell: { fontSize: 11, fontWeight: "700", letterSpacing: 0.5, textAlign: "center" },
  setIdx: { width: 30, height: 30, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  cellInput: { textAlign: "center", borderRadius: 9, paddingVertical: 10, paddingHorizontal: 4, fontWeight: "600", fontSize: 16 },
  setDel: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  notesInput: { marginHorizontal: 12, marginTop: 8, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, minHeight: 40 },

  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.4)" },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingBottom: 28, maxHeight: "88%" },
  grip: { width: 38, height: 5, borderRadius: 3, opacity: 0.4, alignSelf: "center", marginTop: 10, marginBottom: 4 },
  sheetHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  sheetForm: { padding: 18, gap: 16 },
  fieldLabel: { fontSize: 13, fontWeight: "600", marginBottom: 6 },
  fieldInput: { borderRadius: 12, padding: 14, fontSize: 16 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20 },
});
