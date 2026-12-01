-- Permissions for the proxy to trex under /WebAPI/trex/* (idempotent, runs on
-- every startup). WebAPI checks these before forwarding a request, and tells
-- trex which user it is and whether they are an admin.
--
--   trex:pythia  use the Pythia assistant (/WebAPI/trex/pythia/*)
--   trex:access  reach the rest of trex (/WebAPI/trex/*)
--   trex:admin   be an administrator inside trex
--
-- Every signed-in user gets Pythia; the admin role gets all three.

DO $$
DECLARE
    public_role_id INTEGER;
    admin_role_id INTEGER;
    perm RECORD;
    perm_id INTEGER;
BEGIN
    SELECT id INTO public_role_id FROM webapi.sec_role WHERE name = 'public';
    IF public_role_id IS NULL THEN
        INSERT INTO webapi.sec_role (name, system_role) VALUES ('public', true) RETURNING id INTO public_role_id;
    END IF;

    SELECT id INTO admin_role_id FROM webapi.sec_role WHERE name = 'admin';
    IF admin_role_id IS NULL THEN
        INSERT INTO webapi.sec_role (name) VALUES ('admin') RETURNING id INTO admin_role_id;
    END IF;

    PERFORM setval('webapi.sec_permission_sequence',
        GREATEST(COALESCE((SELECT MAX(id) FROM webapi.sec_permission), 0),
                 (SELECT last_value FROM webapi.sec_permission_sequence)) + 1, false);

    FOR perm IN
        SELECT * FROM (VALUES
            ('trex:pythia', 'Use the Pythia assistant', true),
            ('trex:access', 'Reach trex endpoints under /WebAPI/trex/*', false),
            ('trex:admin',  'Act as an administrator inside trex', false)
        ) AS p(value, description, for_everyone)
    LOOP
        INSERT INTO webapi.sec_permission (value, description)
        VALUES (perm.value, perm.description)
        ON CONFLICT (value) DO NOTHING;

        SELECT id INTO perm_id FROM webapi.sec_permission WHERE value = perm.value;

        INSERT INTO webapi.sec_role_permission (role_id, permission_id)
        VALUES (admin_role_id, perm_id)
        ON CONFLICT DO NOTHING;

        IF perm.for_everyone THEN
            INSERT INTO webapi.sec_role_permission (role_id, permission_id)
            VALUES (public_role_id, perm_id)
            ON CONFLICT DO NOTHING;
        END IF;
    END LOOP;
END $$;

-- Verify
SELECT r.name AS role_name, p.value
FROM webapi.sec_role_permission rp
JOIN webapi.sec_role r ON rp.role_id = r.id
JOIN webapi.sec_permission p ON rp.permission_id = p.id
WHERE p.value LIKE 'trex:%'
ORDER BY 1, 2;
