class_name OfficeTeams
extends RefCounted
## The ten animals in desk order, as in lib/live/teams.ts (TEAMS). The deck route sends the same ids;
## this list is only for placing them before the first answer and for the demo.

const ALL := [
	{"id": "mail", "name": "收件台", "animal": "bee", "char": "蜜柚"},
	{"id": "boss", "name": "总管", "animal": "fox", "char": "小橘"},
	{"id": "ops", "name": "值班运维", "animal": "hedgehog", "char": "球球"},
	{"id": "dev", "name": "项目", "animal": "beaver", "char": "阿木"},
	{"id": "art", "name": "美术", "animal": "panda", "char": "团子"},
	{"id": "biz", "name": "接单", "animal": "penguin", "char": "波波"},
	{"id": "lock", "name": "Kero Lock", "animal": "frog", "char": "青柠"},
	{"id": "school", "name": "学校", "animal": "owl", "char": "墨白"},
	{"id": "home", "name": "家", "animal": "bichon", "char": "豆豆"},
	{"id": "money", "name": "钱和车", "animal": "squirrel", "char": "栗子"},
]
