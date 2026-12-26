import assert from "node:assert/strict";
import test from "node:test";
import { fieldIssue } from "../frontend/src/input-validation.ts";

test("email checks domain labels and local dot placement", () => {
  for (const address of ["me@localhost","me@bad..com","me@bad-.com","me@dept.123","me@x.c","x..y@a.org"])
    assert.ok(fieldIssue("email", address));
  assert.equal(fieldIssue("email","citizen+tag@dept.example.edu.pk"), "");
});
test("free text, names, new passwords and codes reject invalid content", () => {
  for (const [field,value] of [["name","123"],["name","..."],["new-password"," ".repeat(12)],
    ["code","!".repeat(32)],["description"," ... "],["description","text\x00"]])
    assert.ok(fieldIssue(field,value));
  assert.equal(fieldIssue("name","علی O’Neil-Smith"),"");
  assert.equal(fieldIssue("description","سموگ"),"");
  assert.equal(fieldIssue("code","-_".repeat(16)),"");
  assert.equal(fieldIssue("code","001234"),"");
  for (const invalid of ["12345","1234567","AB1234"]) assert.ok(fieldIssue("code",invalid));
});
